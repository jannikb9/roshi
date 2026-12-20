//! What's on the board: problem spaces, the groups in them, and the tasks in both. They live in a
//! SQLite database in the app's data folder. A task always belongs to a problem space; its group
//! is optional, so tasks can be written down first and grouped later.

use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};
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
    /// One of the colors the board offers, by name, as a group's icon is too.
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: i64,
    pub space_id: i64,
    pub name: String,
    pub icon: String,
    pub color: String,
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
    Ok(Space { id: row.get("id")?, name: row.get("name")?, question: row.get("question")?, color: row.get("color")? })
}

fn group_from_row(row: &Row) -> rusqlite::Result<Group> {
    Ok(Group { id: row.get("id")?, space_id: row.get("space_id")?, name: row.get("name")?, icon: row.get("icon")?, color: row.get("color")? })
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

/// What changed about the tables since the first version, oldest first. The database's
/// `user_version` says how many it has had.
const UPGRADES: [&str; 2] = [
    "ALTER TABLE spaces ADD COLUMN color TEXT NOT NULL DEFAULT 'gray';
    ALTER TABLE task_groups ADD COLUMN icon TEXT NOT NULL DEFAULT 'layers';
    ALTER TABLE task_groups ADD COLUMN color TEXT NOT NULL DEFAULT 'gray';",
    // Where a group comes among those of its problem space: so far, as they were created.
    "ALTER TABLE task_groups ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
    UPDATE task_groups SET position = id;",
];

fn upgrade(conn: &Connection) -> rusqlite::Result<()> {
    let done = || conn.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0));
    let all = UPGRADES.len() as u32;
    if done()? >= all {
        return Ok(());
    }
    // Commands open the database side by side: whichever comes second finds it done.
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    for upgrade in UPGRADES.iter().skip(done()? as usize) {
        tx.execute_batch(upgrade)?;
    }
    tx.pragma_update(None, "user_version", all.max(done()?))?;
    tx.commit()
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
        sql(upgrade(&conn))?;
        Ok(Self { conn })
    }

    /// Everything, in the order it was created, and groups in the order they were put in.
    pub fn board(&self) -> Result<Board> {
        fn all<T>(conn: &Connection, table: &str, order: &str, from_row: fn(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
            let mut stmt = sql(conn.prepare(&format!("SELECT * FROM {table} ORDER BY {order}")))?;
            let rows = sql(stmt.query_map([], from_row))?;
            sql(rows.collect())
        }
        Ok(Board {
            spaces: all(&self.conn, "spaces", "id", space_from_row)?,
            groups: all(&self.conn, "task_groups", "position, id", group_from_row)?,
            tasks: all(&self.conn, "tasks", "id", task_from_row)?,
        })
    }

    /// Creates a problem space, or changes the one with `id`.
    pub fn save_space(&self, id: Option<i64>, name: &str, question: &str, color: &str) -> Result<Space> {
        let (name, question) = (required(name, "The name")?, question.trim());
        let saved = match id {
            Some(id) => self.conn.query_row(
                "UPDATE spaces SET name = ?2, question = ?3, color = ?4 WHERE id = ?1 RETURNING *",
                params![id, name, question, color],
                space_from_row,
            ),
            None => self.conn.query_row(
                "INSERT INTO spaces (name, question, color, created_at) VALUES (?1, ?2, ?3, ?4) RETURNING *",
                params![name, question, color, now_ms()],
                space_from_row,
            ),
        };
        sql(saved.optional())?.ok_or_else(|| "That problem space is gone".into())
    }

    /// Creates a group in `space_id`, after the others there, or changes the one with `id` (which stays in its space).
    pub fn save_group(&self, id: Option<i64>, space_id: i64, name: &str, icon: &str, color: &str) -> Result<Group> {
        let name = required(name, "The name")?;
        let saved = match id {
            Some(id) => self.conn.query_row(
                "UPDATE task_groups SET name = ?2, icon = ?3, color = ?4 WHERE id = ?1 RETURNING *",
                params![id, name, icon, color],
                group_from_row,
            ),
            None => self.conn.query_row(
                "INSERT INTO task_groups (space_id, name, icon, color, created_at, position)
                VALUES (?1, ?2, ?3, ?4, ?5, (SELECT ifnull(max(position), 0) + 1 FROM task_groups WHERE space_id = ?1)) RETURNING *",
                params![space_id, name, icon, color, now_ms()],
                group_from_row,
            ),
        };
        sql(saved.optional())?.ok_or_else(|| "That group is gone".into())
    }

    /// Puts a group, with its tasks, in `space_id`: before the group `before` there, or after them all.
    pub fn move_group(&self, id: i64, space_id: i64, before: Option<i64>) -> Result<()> {
        // Dropped without a commit, it undoes everything.
        let tx = sql(self.conn.unchecked_transaction())?;
        let mut order: Vec<i64> = {
            let mut stmt = sql(tx.prepare("SELECT id FROM task_groups WHERE space_id = ?1 AND id <> ?2 ORDER BY position, id"))?;
            let rows = sql(stmt.query_map([space_id, id], |r| r.get(0)))?;
            sql(rows.collect())?
        };
        let at = match before {
            Some(before) => order.iter().position(|&group| group == before).ok_or("The group it goes before is gone")?,
            None => order.len(),
        };
        order.insert(at, id);
        if sql(tx.execute("UPDATE task_groups SET space_id = ?2 WHERE id = ?1", [id, space_id]))? == 0 {
            return Err("That group is gone".into());
        }
        sql(tx.execute("UPDATE tasks SET space_id = ?2 WHERE group_id = ?1", [id, space_id]))?;
        for (position, group) in (1i64..).zip(order) {
            sql(tx.execute("UPDATE task_groups SET position = ?2 WHERE id = ?1", [group, position]))?;
        }
        sql(tx.commit())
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
pub async fn save_space(id: Option<i64>, name: String, question: String, color: String) -> Result<Space> {
    with_store(move |s| s.save_space(id, &name, &question, &color)).await
}

#[tauri::command]
pub async fn delete_space(id: i64) -> Result<()> {
    with_store(move |s| s.delete_space(id)).await
}

#[tauri::command]
pub async fn save_group(id: Option<i64>, space_id: i64, name: String, icon: String, color: String) -> Result<Group> {
    with_store(move |s| s.save_group(id, space_id, &name, &icon, &color)).await
}

#[tauri::command]
pub async fn move_group(id: i64, space_id: i64, before: Option<i64>) -> Result<()> {
    with_store(move |s| s.move_group(id, space_id, before)).await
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
        let space = store.save_space(None, " Checkout ", "Why do people leave?", "gray").unwrap();
        assert_eq!(space.name, "Checkout");
        let group = store.save_group(None, space.id, "Sessions", "layers", "gray").unwrap();
        let task = store.save_task(None, space.id, None, "Watch 20 sessions", "").unwrap();
        // Written down first, grouped later.
        assert_eq!(task.group_id, None);
        store.save_task(Some(task.id), space.id, Some(group.id), "Watch 30 sessions", "First orders only").unwrap();
        store.save_space(Some(space.id), "Payment", "", "pink").unwrap();
        store.save_group(Some(group.id), space.id, "Recordings", "video", "blue").unwrap();
        drop(store);

        let board = Store::open_at(&dir.join(DB_FILE)).unwrap().board().unwrap();
        assert_eq!((board.spaces[0].name.as_str(), board.groups[0].name.as_str()), ("Payment", "Recordings"));
        assert_eq!((board.spaces[0].color.as_str(), board.groups[0].icon.as_str(), board.groups[0].color.as_str()), ("pink", "video", "blue"));
        let saved = &board.tasks[0];
        assert_eq!((saved.group_id, saved.title.as_str(), saved.notes.as_str()), (Some(group.id), "Watch 30 sessions", "First orders only"));
        assert_eq!(board.tasks.len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn refuses_empty_names_and_groups_of_another_space() {
        let (dir, store) = fixture("refuses");
        assert!(store.save_space(None, "  ", "", "gray").is_err());
        let (a, b) = (store.save_space(None, "A", "", "gray").unwrap(), store.save_space(None, "B", "", "gray").unwrap());
        let group = store.save_group(None, b.id, "In B", "layers", "gray").unwrap();
        assert!(store.save_task(None, a.id, Some(group.id), "x", "").is_err());
        assert!(store.save_task(None, a.id, None, " ", "").is_err());
        assert!(store.save_group(None, 999, "Nowhere", "layers", "gray").is_err());
        assert!(store.save_task(Some(999), a.id, None, "Gone", "").is_err());
        assert!(store.board().unwrap().tasks.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_database_from_before_colors_keeps_everything() {
        let dir = std::env::temp_dir().join(format!("roshi-before-colors-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(DB_FILE);
        Connection::open(&path)
            .unwrap()
            .execute_batch(
                "CREATE TABLE spaces (id INTEGER PRIMARY KEY, name TEXT NOT NULL, question TEXT NOT NULL, created_at INTEGER NOT NULL);
                CREATE TABLE task_groups (id INTEGER PRIMARY KEY, space_id INTEGER NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
                    name TEXT NOT NULL, created_at INTEGER NOT NULL);
                CREATE TABLE tasks (id INTEGER PRIMARY KEY, space_id INTEGER NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
                    group_id INTEGER REFERENCES task_groups (id) ON DELETE SET NULL, title TEXT NOT NULL, notes TEXT NOT NULL, created_at INTEGER NOT NULL);
                INSERT INTO spaces VALUES (1, 'Activation', 'Why?', 0);
                INSERT INTO task_groups VALUES (1, 1, 'Sessions', 0);
                INSERT INTO tasks VALUES (1, 1, 1, 'Watch', 'Ten', 0);",
            )
            .unwrap();
        // As the app does: several commands at once, each opening the database.
        let opened: Vec<_> = (0..8).map(|_| std::thread::spawn({ let path = path.clone(); move || Store::open_at(&path).map(|_| ()) })).collect();
        for thread in opened {
            thread.join().unwrap().unwrap();
        }
        let board = Store::open_at(&path).unwrap().board().unwrap();
        assert_eq!(board.spaces, [Space { id: 1, name: "Activation".into(), question: "Why?".into(), color: "gray".into() }]);
        assert_eq!(board.groups, [Group { id: 1, space_id: 1, name: "Sessions".into(), icon: "layers".into(), color: "gray".into() }]);
        assert_eq!((board.tasks.len(), board.tasks[0].group_id, board.tasks[0].notes.as_str()), (1, Some(1), "Ten"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_group_moves_with_its_tasks() {
        let (dir, store) = fixture("moves");
        let (a, b) = (store.save_space(None, "A", "", "gray").unwrap().id, store.save_space(None, "B", "", "gray").unwrap().id);
        let group = |space, name| store.save_group(None, space, name, "layers", "gray").unwrap().id;
        let (one, two, three, other) = (group(a, "1"), group(a, "2"), group(a, "3"), group(b, "4"));
        let task = store.save_task(None, a, Some(three), "In 3", "").unwrap().id;
        let order = |space| store.board().unwrap().groups.iter().filter(|g| g.space_id == space).map(|g| g.id).collect::<Vec<_>>();

        store.move_group(three, a, Some(one)).unwrap();
        assert_eq!(order(a), [three, one, two]);
        store.move_group(three, a, None).unwrap();
        assert_eq!(order(a), [one, two, three]);
        store.move_group(three, b, Some(other)).unwrap();
        assert_eq!((order(a), order(b)), (vec![one, two], vec![three, other]));
        let moved = &store.board().unwrap().tasks[0];
        assert_eq!((moved.id, moved.space_id, moved.group_id), (task, b, Some(three)));
        // A new one goes last, however the others were moved.
        let new = group(b, "5");
        assert_eq!(order(b), [three, other, new]);

        // Nothing moves if it can't go there.
        assert!(store.move_group(three, a, Some(other)).is_err());
        assert!(store.move_group(three, 999, None).is_err());
        assert!(store.move_group(999, a, None).is_err());
        assert_eq!((order(a), order(b)), (vec![one, two], vec![three, other, new]));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_database_with_colors_keeps_its_order() {
        let (dir, store) = fixture("order");
        let space = store.save_space(None, "A", "", "pink").unwrap().id;
        for name in ["1", "2"] {
            store.save_group(None, space, name, "video", "blue").unwrap();
        }
        // As the version before left it.
        store.conn.execute_batch("ALTER TABLE task_groups DROP COLUMN position; PRAGMA user_version = 1;").unwrap();
        drop(store);
        let board = Store::open_at(&dir.join(DB_FILE)).unwrap().board().unwrap();
        assert_eq!(board.groups.iter().map(|g| (g.name.as_str(), g.color.as_str())).collect::<Vec<_>>(), [("1", "blue"), ("2", "blue")]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn deleting_a_group_keeps_its_tasks_and_a_space_takes_them() {
        let (dir, store) = fixture("deletes");
        let space = store.save_space(None, "A", "", "gray").unwrap();
        let other = store.save_space(None, "B", "", "gray").unwrap();
        let group = store.save_group(None, space.id, "G", "layers", "gray").unwrap();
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
