//! What's on the board: problem spaces, the groups in them, and the tasks in both. They live in a
//! SQLite database in the app's data folder. A task always belongs to a problem space; its group
//! is optional, so tasks can be written down first and grouped later.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Must match `identifier` in tauri.conf.json: the database sits in the app's data folder.
const APP_IDENTIFIER: &str = "dev.jb.roshi";
const DB_FILE: &str = "roshi.db";

pub type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Space {
    pub id: i64,
    pub name: String,
    /// What the tasks in it are trying to understand.
    pub question: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: i64,
    pub space_id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: i64,
    pub space_id: i64,
    pub group_id: Option<i64>,
    pub title: String,
    pub notes: String,
}

#[derive(Debug, Serialize)]
pub struct Board {
    pub spaces: Vec<Space>,
    pub groups: Vec<Group>,
    pub tasks: Vec<Task>,
}

fn space_from_row(row: &Row) -> rusqlite::Result<Space> {
    Ok(Space { id: row.get("id")?, name: row.get("name")?, question: row.get("question")? })
}

fn group_from_row(row: &Row) -> rusqlite::Result<Group> {
    Ok(Group { id: row.get("id")?, space_id: row.get("space_id")?, name: row.get("name")? })
}

fn task_from_row(row: &Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get("id")?,
        space_id: row.get("space_id")?,
        group_id: row.get("group_id")?,
        title: row.get("title")?,
        notes: row.get("notes")?,
    })
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

fn sql<T>(result: rusqlite::Result<T>) -> Result<T> {
    result.map_err(|e| format!("Roshi's database: {e}"))
}

/// Where the app keeps its data. `ROSHI_DATA_DIR` moves it, to try the app without touching the
/// real data.
fn db_path() -> PathBuf {
    std::env::var_os("ROSHI_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| dirs::data_dir().unwrap_or_else(std::env::temp_dir).join(APP_IDENTIFIER))
        .join(DB_FILE)
}

/// `text` without surrounding blanks, which can't be all there is to it.
fn required(text: &str, what: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() {
        return Err(format!("{what} can't be empty"));
    }
    Ok(text.to_string())
}

pub struct Store {
    conn: Connection,
}

impl Store {
    pub fn open() -> Result<Self> {
        Self::open_at(&db_path())
    }

    pub fn open_at(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        }
        let conn = sql(Connection::open(path))?;
        sql(conn.busy_timeout(std::time::Duration::from_secs(5)))?;
        sql(conn.pragma_update(None, "foreign_keys", true))?;
        sql(conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS spaces (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                question TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS task_groups (
                id INTEGER PRIMARY KEY,
                space_id INTEGER NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY,
                space_id INTEGER NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
                group_id INTEGER REFERENCES task_groups (id) ON DELETE SET NULL,
                title TEXT NOT NULL,
                notes TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );",
        ))?;
        Ok(Self { conn })
    }

    /// Everything, in the order it was created.
    pub fn board(&self) -> Result<Board> {
        fn all<T>(conn: &Connection, table: &str, from_row: fn(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
            let mut stmt = sql(conn.prepare(&format!("SELECT * FROM {table} ORDER BY id")))?;
            let rows = sql(stmt.query_map([], from_row))?;
            sql(rows.collect())
        }
        Ok(Board {
            spaces: all(&self.conn, "spaces", space_from_row)?,
            groups: all(&self.conn, "task_groups", group_from_row)?,
            tasks: all(&self.conn, "tasks", task_from_row)?,
        })
    }

    /// Creates a problem space, or changes the one with `id`.
    pub fn save_space(&self, id: Option<i64>, name: &str, question: &str) -> Result<Space> {
        let (name, question) = (required(name, "The name")?, question.trim());
        let saved = match id {
            Some(id) => self.conn.query_row(
                "UPDATE spaces SET name = ?2, question = ?3 WHERE id = ?1 RETURNING *",
                params![id, name, question],
                space_from_row,
            ),
            None => self.conn.query_row(
                "INSERT INTO spaces (name, question, created_at) VALUES (?1, ?2, ?3) RETURNING *",
                params![name, question, now_ms()],
                space_from_row,
            ),
        };
        sql(saved.optional())?.ok_or_else(|| "That problem space is gone".into())
    }

    /// Creates a group in `space_id`, or changes the one with `id` (which stays in its space).
    /// Afterwards it holds exactly `task_ids`: they leave the groups they were in, and tasks that
    /// aren't among them are in no group.
    pub fn save_group(&self, id: Option<i64>, space_id: i64, name: &str, task_ids: &[i64]) -> Result<Group> {
        let name = required(name, "The name")?;
        // Dropped without a commit, it undoes everything.
        let tx = sql(self.conn.unchecked_transaction())?;
        let saved = match id {
            Some(id) => tx.query_row("UPDATE task_groups SET name = ?2 WHERE id = ?1 RETURNING *", params![id, name], group_from_row),
            None => tx.query_row(
                "INSERT INTO task_groups (space_id, name, created_at) VALUES (?1, ?2, ?3) RETURNING *",
                params![space_id, name, now_ms()],
                group_from_row,
            ),
        };
        let group = sql(saved.optional())?.ok_or("That group is gone")?;
        sql(tx.execute("UPDATE tasks SET group_id = NULL WHERE group_id = ?1", [group.id]))?;
        for task in task_ids {
            let moved = sql(tx.execute("UPDATE tasks SET group_id = ?1 WHERE id = ?2 AND space_id = ?3", [group.id, *task, group.space_id]))?;
            if moved == 0 {
                return Err("One of those tasks isn't in this problem space anymore".into());
            }
        }
        sql(tx.commit())?;
        Ok(group)
    }

    /// Creates a task, or changes or moves the one with `id`.
    pub fn save_task(&self, id: Option<i64>, space_id: i64, group_id: Option<i64>, title: &str, notes: &str) -> Result<Task> {
        let (title, notes) = (required(title, "The task")?, notes.trim());
        if let Some(group) = group_id {
            let of: Option<i64> =
                sql(self.conn.query_row("SELECT space_id FROM task_groups WHERE id = ?1", [group], |r| r.get(0)).optional())?;
            if of != Some(space_id) {
                return Err("That group isn't in this problem space".into());
            }
        }
        let saved = match id {
            Some(id) => self.conn.query_row(
                "UPDATE tasks SET space_id = ?2, group_id = ?3, title = ?4, notes = ?5 WHERE id = ?1 RETURNING *",
                params![id, space_id, group_id, title, notes],
                task_from_row,
            ),
            None => self.conn.query_row(
                "INSERT INTO tasks (space_id, group_id, title, notes, created_at) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING *",
                params![space_id, group_id, title, notes, now_ms()],
                task_from_row,
            ),
        };
        sql(saved.optional())?.ok_or_else(|| "That task is gone".into())
    }

    /// Deletes a problem space with its groups and tasks.
    pub fn delete_space(&self, id: i64) -> Result<()> {
        sql(self.conn.execute("DELETE FROM spaces WHERE id = ?1", [id])).map(|_| ())
    }

    /// Deletes a group. Its tasks stay in the problem space, in no group.
    pub fn delete_group(&self, id: i64) -> Result<()> {
        sql(self.conn.execute("DELETE FROM task_groups WHERE id = ?1", [id])).map(|_| ())
    }

    pub fn delete_task(&self, id: i64) -> Result<()> {
        sql(self.conn.execute("DELETE FROM tasks WHERE id = ?1", [id])).map(|_| ())
    }
}

// ---------------------------------------------------------------------------------------------
// Tauri commands

/// Runs database work off the main thread.
async fn with_store<T: Send + 'static>(f: impl FnOnce(Store) -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || f(Store::open()?)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn load_board() -> Result<Board> {
    with_store(|s| s.board()).await
}

#[tauri::command]
pub async fn save_space(id: Option<i64>, name: String, question: String) -> Result<Space> {
    with_store(move |s| s.save_space(id, &name, &question)).await
}

#[tauri::command]
pub async fn delete_space(id: i64) -> Result<()> {
    with_store(move |s| s.delete_space(id)).await
}

#[tauri::command]
pub async fn save_group(id: Option<i64>, space_id: i64, name: String, task_ids: Vec<i64>) -> Result<Group> {
    with_store(move |s| s.save_group(id, space_id, &name, &task_ids)).await
}

#[tauri::command]
pub async fn delete_group(id: i64) -> Result<()> {
    with_store(move |s| s.delete_group(id)).await
}

#[tauri::command]
pub async fn save_task(id: Option<i64>, space_id: i64, group_id: Option<i64>, title: String, notes: String) -> Result<Task> {
    with_store(move |s| s.save_task(id, space_id, group_id, &title, &notes)).await
}

#[tauri::command]
pub async fn delete_task(id: i64) -> Result<()> {
    with_store(move |s| s.delete_task(id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> (PathBuf, Store) {
        let dir = std::env::temp_dir().join(format!("roshi-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open_at(&dir.join(DB_FILE)).unwrap();
        (dir, store)
    }

    #[test]
    fn keeps_what_was_created_and_changed() {
        let (dir, store) = fixture("keeps");
        let space = store.save_space(None, " Checkout ", "Why do people leave?").unwrap();
        assert_eq!(space.name, "Checkout");
        let group = store.save_group(None, space.id, "Sessions", &[]).unwrap();
        let task = store.save_task(None, space.id, None, "Watch 20 sessions", "").unwrap();
        // Written down first, grouped later.
        assert_eq!(task.group_id, None);
        store.save_task(Some(task.id), space.id, Some(group.id), "Watch 30 sessions", "First orders only").unwrap();
        store.save_space(Some(space.id), "Payment", "").unwrap();
        store.save_group(Some(group.id), space.id, "Recordings", &[task.id]).unwrap();
        drop(store);

        let board = Store::open_at(&dir.join(DB_FILE)).unwrap().board().unwrap();
        assert_eq!((board.spaces[0].name.as_str(), board.groups[0].name.as_str()), ("Payment", "Recordings"));
        let saved = &board.tasks[0];
        assert_eq!((saved.group_id, saved.title.as_str(), saved.notes.as_str()), (Some(group.id), "Watch 30 sessions", "First orders only"));
        assert_eq!(board.tasks.len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn refuses_empty_names_and_groups_of_another_space() {
        let (dir, store) = fixture("refuses");
        assert!(store.save_space(None, "  ", "").is_err());
        let (a, b) = (store.save_space(None, "A", "").unwrap(), store.save_space(None, "B", "").unwrap());
        let group = store.save_group(None, b.id, "In B", &[]).unwrap();
        assert!(store.save_task(None, a.id, Some(group.id), "x", "").is_err());
        assert!(store.save_task(None, a.id, None, " ", "").is_err());
        assert!(store.save_group(None, 999, "Nowhere", &[]).is_err());
        assert!(store.save_task(Some(999), a.id, None, "Gone", "").is_err());
        assert!(store.board().unwrap().tasks.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_group_holds_the_tasks_it_is_saved_with() {
        let (dir, store) = fixture("groups");
        let (space, other) = (store.save_space(None, "A", "").unwrap(), store.save_space(None, "B", "").unwrap());
        let task = |space_id, title| store.save_task(None, space_id, None, title, "").unwrap().id;
        let (one, two, three, elsewhere) = (task(space.id, "1"), task(space.id, "2"), task(space.id, "3"), task(other.id, "4"));
        let groups = || store.board().unwrap().tasks.iter().map(|t| t.group_id).collect::<Vec<_>>();

        let first = store.save_group(None, space.id, "First", &[one, two]).unwrap().id;
        assert_eq!(groups(), [Some(first), Some(first), None, None]);
        // Tasks move over from another group, and leave one they're no longer among.
        let second = store.save_group(None, space.id, "Second", &[two, three]).unwrap().id;
        assert_eq!(groups(), [Some(first), Some(second), Some(second), None]);
        store.save_group(Some(second), space.id, "Second", &[three]).unwrap();
        assert_eq!(groups(), [Some(first), None, Some(second), None]);

        // All or nothing: no group without its tasks.
        assert!(store.save_group(None, space.id, "Third", &[one, elsewhere]).is_err());
        assert_eq!(groups(), [Some(first), None, Some(second), None]);
        assert_eq!(store.board().unwrap().groups.len(), 2);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn deleting_a_group_keeps_its_tasks_and_a_space_takes_them() {
        let (dir, store) = fixture("deletes");
        let space = store.save_space(None, "A", "").unwrap();
        let other = store.save_space(None, "B", "").unwrap();
        let group = store.save_group(None, space.id, "G", &[]).unwrap();
        store.save_task(None, space.id, Some(group.id), "One", "").unwrap();
        let kept = store.save_task(None, other.id, None, "Two", "").unwrap();
        store.delete_group(group.id).unwrap();
        let board = store.board().unwrap();
        assert!(board.groups.is_empty());
        assert_eq!((board.tasks.len(), board.tasks[0].group_id), (2, None));
        store.delete_space(space.id).unwrap();
        assert_eq!(store.board().unwrap().tasks, [kept]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
