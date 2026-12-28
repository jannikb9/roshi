//! Workspaces: boards that have nothing to do with each other. Each has its own problem spaces, tasks,
//! runs, action items, revisions, limits and agent, so each is a database file of its own. Which there
//! are is in a small database next to them. Each one's Linear login is in the keychain.
//!
//! The first workspace is the board from before there were any: it keeps its file, and commands that
//! name no workspace mean it, so that agents scheduled back then go on as they did.

use crate::board::{data_dir, now_ms, required, sql, Result, Store};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const FIRST: i64 = 1;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: i64,
    pub name: String,
    /// How many of its runs wait for you to review them.
    pub to_review: i64,
}

/// How an agent names a run. Every workspace counts its own, so the number alone would say another
/// workspace's run too: only the first one's go without the workspace, as they always did.
pub fn run_name(workspace: i64, run: i64) -> String {
    if workspace == FIRST {
        run.to_string()
    } else {
        format!("{workspace}-{run}")
    }
}

/// The workspace and the run that `run_name` names.
pub fn parse_run(name: &str) -> Option<(i64, i64)> {
    match name.split_once('-') {
        Some((workspace, run)) => Some((workspace.parse().ok()?, run.parse().ok()?)),
        None => Some((FIRST, name.parse().ok()?)),
    }
}

/// What a workspace's file is called.
pub fn file_name(id: i64) -> String {
    if id == FIRST {
        "roshi.db".into()
    } else {
        format!("workspace-{id}.db")
    }
}

pub struct Workspaces {
    conn: Connection,
    dir: PathBuf,
}

impl Workspaces {
    pub fn open() -> Result<Self> {
        Self::open_in(data_dir())
    }

    pub fn open_in(dir: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let conn = sql(Connection::open(dir.join("workspaces.db")))?;
        sql(conn.busy_timeout(std::time::Duration::from_secs(5)))?;
        let new = || conn.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0)).map(|v| v == 0);
        if sql(new())? {
            // Commands open it side by side: whichever comes second finds it done.
            let tx = sql(Transaction::new_unchecked(&conn, TransactionBehavior::Immediate))?;
            if sql(new())? {
                // A number is never given out twice: an agent may still ask for one that's gone.
                sql(tx.execute_batch("CREATE TABLE workspaces (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, created_at INTEGER NOT NULL);"))?;
                sql(tx.execute("INSERT INTO workspaces (id, name, created_at) VALUES (?1, 'My workspace', ?2)", params![FIRST, now_ms()]))?;
                sql(tx.pragma_update(None, "user_version", 1))?;
            }
            sql(tx.commit())?;
        }
        Ok(Self { conn, dir })
    }

    fn file(&self, id: i64) -> PathBuf {
        self.dir.join(file_name(id))
    }

    /// Their numbers, in the order they were created.
    pub fn ids(&self) -> Result<Vec<i64>> {
        let mut stmt = sql(self.conn.prepare("SELECT id FROM workspaces ORDER BY id"))?;
        let rows = sql(stmt.query_map([], |r| r.get(0)))?;
        sql(rows.collect())
    }

    fn name(&self, id: i64) -> Result<Option<String>> {
        sql(self.conn.query_row("SELECT name FROM workspaces WHERE id = ?1", [id], |r| r.get(0)).optional())
    }

    /// What's in a workspace.
    pub fn store(&self, id: i64) -> Result<Store> {
        // Opening the file would create it.
        self.name(id)?.ok_or_else(|| format!("Roshi has no workspace {id}. It may have been deleted."))?;
        Store::open_at(&self.file(id))
    }

    fn workspace(&self, id: i64, name: String) -> Result<Workspace> {
        Ok(Workspace { id, name, to_review: self.store(id)?.to_review()? })
    }

    pub fn list(&self) -> Result<Vec<Workspace>> {
        self.ids()?.into_iter().filter_map(|id| self.name(id).transpose().map(|name| self.workspace(id, name?))).collect()
    }

    /// Creates an empty workspace, or renames the one with `id`.
    pub fn save(&self, id: Option<i64>, name: &str) -> Result<Workspace> {
        let name = required(name, "The name")?;
        let id = match id {
            Some(id) => {
                if sql(self.conn.execute("UPDATE workspaces SET name = ?2 WHERE id = ?1", params![id, name]))? == 0 {
                    return Err("That workspace is gone".into());
                }
                id
            }
            None => {
                sql(self.conn.execute("INSERT INTO workspaces (name, created_at) VALUES (?1, ?2)", params![name, now_ms()]))?;
                self.conn.last_insert_rowid()
            }
        };
        self.workspace(id, name)
    }

    /// Creates a workspace with an exported board in it, or none if the file can't be imported.
    pub fn import(&self, name: &str, path: &Path) -> Result<Workspace> {
        let Workspace { id, name, .. } = self.save(None, name)?;
        if let Err(e) = self.store(id).and_then(|store| store.import_from(path, true)) {
            self.delete(id)?;
            return Err(e);
        }
        self.workspace(id, name)
    }

    /// Deletes a workspace with everything in it. There's always one left.
    pub fn delete(&self, id: i64) -> Result<()> {
        let deleted = sql(self.conn.execute("DELETE FROM workspaces WHERE id = ?1 AND (SELECT COUNT(*) FROM workspaces) > 1", [id]))?;
        if deleted == 0 {
            return Err(if self.name(id)?.is_some() { "The only workspace can't be deleted" } else { "That workspace is gone" }.into());
        }
        let file = self.file(id);
        match std::fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Its file is still there, at {}: {e}", file.display())),
            _ => Ok(()),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Tauri commands

async fn with_workspaces<T: Send + 'static>(f: impl FnOnce(Workspaces) -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || f(Workspaces::open()?)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn workspaces() -> Result<Vec<Workspace>> {
    with_workspaces(|w| w.list()).await
}

#[tauri::command]
pub async fn save_workspace(id: Option<i64>, name: String) -> Result<Workspace> {
    with_workspaces(move |w| w.save(id, &name)).await
}

#[tauri::command]
pub async fn delete_workspace(id: i64) -> Result<()> {
    with_workspaces(move |w| {
        w.delete(id)?;
        crate::linear::forget(id);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn import_workspace(name: String, path: PathBuf) -> Result<Workspace> {
    with_workspaces(move |w| w.import(&name, &path)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("roshi-workspace-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn the_board_there_was_is_the_first_workspace() {
        let dir = fixture("first");
        Store::open_at(&dir.join("roshi.db")).unwrap().save_space(None, "Checkout", "", "gray").unwrap();
        // As the app does: several commands at once, each opening it.
        let opened: Vec<_> = (0..8).map(|_| std::thread::spawn({ let dir = dir.clone(); move || Workspaces::open_in(dir).map(|_| ()) })).collect();
        for thread in opened {
            thread.join().unwrap().unwrap();
        }
        let all = Workspaces::open_in(dir.clone()).unwrap();
        assert_eq!(all.list().unwrap(), [Workspace { id: FIRST, name: "My workspace".into(), to_review: 0 }]);
        assert_eq!(all.store(FIRST).unwrap().board().unwrap().spaces[0].name, "Checkout");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn workspaces_have_nothing_in_common() {
        let dir = fixture("apart");
        let all = Workspaces::open_in(dir.clone()).unwrap();
        let other = all.save(None, " Shop ").unwrap();
        assert_eq!((other.id, other.name.as_str()), (2, "Shop"));
        let (a, b) = (all.store(FIRST).unwrap(), all.store(other.id).unwrap());
        for (store, title) in [(&a, "In A"), (&b, "In B")] {
            let space = store.save_space(None, "S", "", "gray").unwrap().id;
            store.save_task(None, space, None, title, "", "Do it").unwrap();
        }
        a.connect_agent("every hour").unwrap();
        a.set_run_limit(1).unwrap();
        a.save_action_item(None, "Fix", "", 0).unwrap();
        a.save_revision("Mine").unwrap();
        let run = a.start_run(1, "m").unwrap().id;
        a.complete_run(run, "Done", &[], &[], None).unwrap();

        let (board, settings) = (b.board().unwrap(), b.settings().unwrap());
        assert_eq!((board.tasks[0].title.as_str(), board.runs.len(), board.action_items.len()), ("In B", 0, 0));
        assert_eq!((settings.agent, settings.run_limit, b.revisions().unwrap().len()), (None, 5, 0));
        // A full one doesn't hold up the other.
        assert_eq!((a.due().unwrap().slots, b.due().unwrap().slots), (0, 1));
        assert_eq!(all.list().unwrap().iter().map(|w| w.to_review).collect::<Vec<_>>(), [1, 0]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_deleted_workspace_is_gone_with_its_number() {
        let dir = fixture("deleted");
        let all = Workspaces::open_in(dir.clone()).unwrap();
        assert!(all.delete(FIRST).unwrap_err().contains("only workspace"));
        assert!(all.save(None, " ").is_err());
        let two = all.save(None, "Two").unwrap().id;
        assert_eq!(all.save(Some(two), "Second").unwrap().name, "Second");
        assert!(dir.join("workspace-2.db").exists());
        all.delete(two).unwrap();
        assert!(!dir.join("workspace-2.db").exists());
        assert!(all.store(two).err().unwrap().contains("no workspace 2"));
        assert!(!dir.join("workspace-2.db").exists());
        assert!(all.delete(two).is_err() && all.save(Some(two), "x").is_err());

        // Not even the first has to stay, and it doesn't come back.
        assert_eq!(all.save(None, "Three").unwrap().id, 3);
        all.delete(FIRST).unwrap();
        assert_eq!(Workspaces::open_in(dir.clone()).unwrap().ids().unwrap(), [3]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_exported_board_becomes_a_workspace_or_nothing_does() {
        let dir = fixture("import");
        let all = Workspaces::open_in(dir.clone()).unwrap();
        let first = all.store(FIRST).unwrap();
        let space = first.save_space(None, "Checkout", "", "gray").unwrap().id;
        let task = first.save_task(None, space, None, "Watch", "", "Watch ten.").unwrap().id;
        let run = first.start_run(task, "m").unwrap().id;
        first.complete_run(run, "Done", &[], &[], None).unwrap();
        first.connect_agent("every hour").unwrap();
        let file = dir.join("Board.roshi");
        first.export_to(&file).unwrap();

        let made = all.import(" Copy ", &file).unwrap();
        assert_eq!(made, Workspace { id: 2, name: "Copy".into(), to_review: 1 });
        let copy = all.store(2).unwrap();
        assert_eq!(copy.board().unwrap().tasks[0].title, "Watch");
        assert_eq!((copy.settings().unwrap().agent, copy.revisions().unwrap().len()), (None, 0));
        // From then on they're apart.
        copy.delete_space(space).unwrap();
        assert_eq!(first.board().unwrap().spaces.len(), 1);

        std::fs::write(&file, "Not a board").unwrap();
        assert!(all.import("Broken", &file).is_err());
        assert_eq!(all.ids().unwrap(), [FIRST, 2]);
        assert!(!dir.join("workspace-3.db").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_run_is_named_with_its_workspace() {
        assert_eq!((run_name(FIRST, 12), run_name(3, 12)), ("12".into(), "3-12".into()));
        assert_eq!((parse_run("12"), parse_run("3-12")), (Some((FIRST, 12)), Some((3, 12))));
        assert_eq!((parse_run("x"), parse_run("3-"), parse_run("-3")), (None, None, None));
    }
}
