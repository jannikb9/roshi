//! What's on the board: problem spaces, the groups in them, and the tasks in both. They live in a
//! SQLite database in the app's data folder, one for each workspace (see workspace.rs). A task always belongs to a problem space; its group
//! is optional, so tasks can be written down first and grouped later. Each time a task is done is a
//! run, and the runs are its history. A run can suggest action items, which become real ones once
//! they're added to the list.

use crate::schedule::Schedule;
use crate::workspace::Workspaces;
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Must match `identifier` in tauri.conf.json: the database sits in the app's data folder.
const APP_IDENTIFIER: &str = "dev.jb.roshi";

/// How long a task's memory may be. Every run reads all of it, and agents' tools cut off long output.
pub const MEMORY_LIMIT: usize = 20_000;

const GONE: &str = "That task is gone";
const NO_RESULT: &str = "That run is gone or still in progress";

pub type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Space {
    pub id: i64,
    pub name: String,
    /// What the tasks in it are trying to understand.
    pub question: String,
    /// One of the colors the board offers, by name, as a group's icon is too.
    pub color: String,
    /// Where on the board you put it. Until you do, the board lays it out itself.
    pub x: Option<i64>,
    pub y: Option<i64>,
}

/// Text put anywhere on the board, which belongs to nothing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: i64,
    pub text: String,
    pub color: String,
    pub x: i64,
    pub y: i64,
    /// Boards saved before notes had one don't say.
    #[serde(default = "note_width")]
    pub width: i64,
    pub created_at: i64,
}

fn note_width() -> i64 {
    220
}

/// Where a problem space or a note goes on the board.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Position {
    pub id: i64,
    pub x: i64,
    pub y: i64,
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
    /// What it's about and how an agent does it, in Markdown, or nothing.
    pub notes: String,
    /// What you want to tell its next run, and only that one: see `begin_run`. Often nothing.
    pub message: String,
    /// When it's due, or nothing while it's in the queue instead.
    pub schedule: Option<Schedule>,
    /// Whether agents don't get it for now, with all it has kept for later.
    pub disabled: bool,
    /// Whether you don't want its runs to suggest tasks.
    pub no_suggestions: bool,
}

/// One time an agent did a task. It's in progress until it's completed, which is when it gets its result.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: i64,
    pub task_id: i64,
    /// The model that did it, by its id.
    pub model: String,
    /// What you told this run alone, in Markdown, or nothing.
    pub message: String,
    /// What came out, in Markdown. Empty while it's in progress.
    pub result: String,
    pub started_at: i64,
    pub completed_at: Option<i64>,
    /// When you looked at what came out. Until then the run is open, and its task isn't due.
    pub reviewed_at: Option<i64>,
    /// Whether you marked what came out as useful, which says how well its task does.
    pub useful: bool,
    /// What it left for the task's next runs, in Markdown, if it changed that: see `Store::memory`.
    pub memory: Option<String>,
    /// The names of the files that came out with it. The app loads each from `artifact::SCHEME` when it's shown.
    pub artifacts: Vec<String>,
    pub suggestions: Vec<Suggestion>,
}

/// A file that a run made. So far that's HTML, for results that are a small website.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Artifact {
    pub name: String,
    pub content: String,
}

/// An action item as the agent suggested it. It stays with its run as it is, whatever becomes of it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Suggestion {
    pub id: i64,
    pub title: String,
    pub description: String,
    pub priority: i64,
}

#[derive(Debug, Deserialize)]
pub struct NewSuggestion {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub priority: i64,
}

/// Something to do, much like a ticket in Linear, which it can be turned into.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionItem {
    pub id: i64,
    /// What it was made from, unless it was written by hand or the run is gone.
    pub suggestion_id: Option<i64>,
    pub title: String,
    pub description: String,
    /// As Linear counts: 0 is none, then 1 to 4 from urgent to low.
    pub priority: i64,
    pub created_at: i64,
    /// Since when it's in progress. It stays once it's done.
    pub started_at: Option<i64>,
    pub done_at: Option<i64>,
    pub ticket: Option<Ticket>,
    /// What its ticket gets in Linear.
    pub labels: Vec<Label>,
}

/// How far an action item is.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Progress {
    ToDo,
    InProgress,
    Done,
}

/// A label in Linear, as it was when it was picked. Its id says which one it is, also once it's renamed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Label {
    pub id: String,
    pub name: String,
    /// In hex: "#EB5757".
    pub color: String,
}

/// The ticket in Linear that an action item became.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ticket {
    /// As people call it: "ENG-123".
    pub name: String,
    pub url: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub spaces: Vec<Space>,
    pub groups: Vec<Group>,
    pub tasks: Vec<Task>,
    /// The latest first.
    pub runs: Vec<Run>,
    pub action_items: Vec<ActionItem>,
    pub notes: Vec<Note>,
    pub settings: crate::due::Settings,
}

fn space_from_row(row: &Row) -> rusqlite::Result<Space> {
    Ok(Space { id: row.get("id")?, name: row.get("name")?, question: row.get("question")?, color: row.get("color")?, x: row.get("x")?, y: row.get("y")? })
}

pub(crate) fn note_from_row(row: &Row) -> rusqlite::Result<Note> {
    Ok(Note { id: row.get("id")?, text: row.get("text")?, color: row.get("color")?, x: row.get("x")?, y: row.get("y")?, width: row.get("width")?, created_at: row.get("created_at")? })
}

fn group_from_row(row: &Row) -> rusqlite::Result<Group> {
    Ok(Group { id: row.get("id")?, space_id: row.get("space_id")?, name: row.get("name")?, icon: row.get("icon")?, color: row.get("color")? })
}

/// A task's schedule as the database has it. One this version can't read is from a newer one, and doesn't count.
pub(crate) fn schedule_from_row(row: &Row) -> rusqlite::Result<Option<Schedule>> {
    Ok(row.get::<_, Option<String>>("schedule")?.and_then(|s| serde_json::from_str(&s).ok()))
}

pub(crate) fn task_from_row(row: &Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get("id")?,
        space_id: row.get("space_id")?,
        group_id: row.get("group_id")?,
        title: row.get("title")?,
        notes: row.get("notes")?,
        message: row.get("message")?,
        schedule: schedule_from_row(row)?,
        disabled: row.get("disabled")?,
        no_suggestions: row.get("no_suggestions")?,
    })
}

pub(crate) fn run_from_row(row: &Row) -> rusqlite::Result<Run> {
    Ok(Run {
        id: row.get("id")?,
        task_id: row.get("task_id")?,
        model: row.get("model")?,
        message: row.get("message")?,
        result: row.get("result")?,
        started_at: row.get("started_at")?,
        completed_at: row.get("completed_at")?,
        reviewed_at: row.get("reviewed_at")?,
        useful: row.get("useful")?,
        memory: row.get("memory")?,
        artifacts: vec![],
        suggestions: vec![],
    })
}

pub(crate) fn suggestion_from_row(row: &Row) -> rusqlite::Result<Suggestion> {
    Ok(Suggestion { id: row.get("id")?, title: row.get("title")?, description: row.get("description")?, priority: row.get("priority")? })
}

pub(crate) fn action_item_from_row(row: &Row) -> rusqlite::Result<ActionItem> {
    let ticket = match (row.get("ticket_name")?, row.get("ticket_url")?) {
        (Some(name), Some(url)) => Some(Ticket { name, url }),
        _ => None,
    };
    let labels: String = row.get("labels")?;
    Ok(ActionItem {
        id: row.get("id")?,
        suggestion_id: row.get("suggestion_id")?,
        title: row.get("title")?,
        description: row.get("description")?,
        priority: row.get("priority")?,
        created_at: row.get("created_at")?,
        started_at: row.get("started_at")?,
        done_at: row.get("done_at")?,
        ticket,
        labels: serde_json::from_str(&labels).unwrap_or_default(),
    })
}

pub(crate) fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

pub(crate) fn sql<T>(result: rusqlite::Result<T>) -> Result<T> {
    result.map_err(|e| format!("Roshi's database: {e}"))
}

/// Where the app keeps its data. `ROSHI_DATA_DIR` moves it, to try the app without touching the
/// real data.
pub fn data_dir() -> PathBuf {
    std::env::var_os("ROSHI_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| dirs::data_dir().unwrap_or_else(std::env::temp_dir).join(APP_IDENTIFIER))
}

/// `text` without surrounding blanks, which can't be all there is to it.
pub(crate) fn required(text: &str, what: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() {
        return Err(format!("{what} can't be empty"));
    }
    Ok(text.to_string())
}

pub(crate) fn priority(priority: i64) -> Result<i64> {
    if !(0..=4).contains(&priority) {
        return Err(format!("{priority} isn't a priority: 0 is none, 1 urgent, 2 high, 3 medium and 4 low"));
    }
    Ok(priority)
}

/// The name of an artifact, which is a file's and no path: an artifact is found by it next to the run's others.
pub(crate) fn artifact_name(name: &str) -> Result<String> {
    let name = required(name, "An artifact's name")?;
    if name.contains(['/', '\\']) {
        return Err(format!("“{name}” can't be an artifact's name: it's a path"));
    }
    if !name.to_lowercase().ends_with(".html") {
        return Err(format!("“{name}” can't be an artifact: only .html files can so far"));
    }
    Ok(name)
}

/// What changed about the tables since the first version, oldest first. The database's
/// `user_version` says how many it has had.
const UPGRADES: [&str; 18] = [
    "ALTER TABLE spaces ADD COLUMN color TEXT NOT NULL DEFAULT 'gray';
    ALTER TABLE task_groups ADD COLUMN icon TEXT NOT NULL DEFAULT 'layers';
    ALTER TABLE task_groups ADD COLUMN color TEXT NOT NULL DEFAULT 'gray';",
    // Where a group comes among those of its problem space: so far, as they were created.
    "ALTER TABLE task_groups ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
    UPDATE task_groups SET position = id;",
    "ALTER TABLE tasks ADD COLUMN agent_prompt TEXT NOT NULL DEFAULT '';",
    // Where a task comes among the due ones when you order them yourself: so far, as they were created.
    "ALTER TABLE tasks ADD COLUMN due_position INTEGER NOT NULL DEFAULT 0;
    UPDATE tasks SET due_position = id;
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    // What was done before runs were reviewed counts as reviewed, so that it doesn't hold up agents.
    "ALTER TABLE runs ADD COLUMN reviewed_at INTEGER;
    UPDATE runs SET reviewed_at = completed_at;",
    "ALTER TABLE runs ADD COLUMN useful INTEGER NOT NULL DEFAULT 0;",
    // Copies of the board (see revision.rs). What's in one comes last, so that listing them doesn't read it.
    "CREATE TABLE revisions (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        automatic INTEGER NOT NULL,
        counts TEXT NOT NULL,
        contents TEXT NOT NULL
    );",
    // As JSON, since they're Linear's and only ever read with their action item.
    "ALTER TABLE action_items ADD COLUMN labels TEXT NOT NULL DEFAULT '[]';",
    "ALTER TABLE runs ADD COLUMN memory TEXT;",
    // As JSON (see schedule.rs), and since when it has that one: the times before it don't count.
    "ALTER TABLE tasks ADD COLUMN schedule TEXT;
    ALTER TABLE tasks ADD COLUMN scheduled_at INTEGER;",
    "ALTER TABLE tasks ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;",
    "ALTER TABLE spaces ADD COLUMN x INTEGER;
    ALTER TABLE spaces ADD COLUMN y INTEGER;
    CREATE TABLE notes (
        id INTEGER PRIMARY KEY,
        text TEXT NOT NULL,
        color TEXT NOT NULL,
        x INTEGER NOT NULL,
        y INTEGER NOT NULL,
        created_at INTEGER NOT NULL
    );",
    // Where a topic comes in the sidebar: so far, as they were created.
    "ALTER TABLE spaces ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
    UPDATE spaces SET position = id;",
    // What you tell a task's next run. It moves to that run when it starts.
    "ALTER TABLE tasks ADD COLUMN message TEXT NOT NULL DEFAULT '';
    ALTER TABLE runs ADD COLUMN message TEXT NOT NULL DEFAULT '';",
    "ALTER TABLE tasks ADD COLUMN no_suggestions INTEGER NOT NULL DEFAULT 0;",
    "ALTER TABLE notes ADD COLUMN width INTEGER NOT NULL DEFAULT 220;",
    "ALTER TABLE action_items ADD COLUMN started_at INTEGER;",
    // What an agent does is part of the description now. See `with_prompt` for boards that were saved before.
    "UPDATE tasks SET notes = CASE WHEN notes = '' THEN agent_prompt ELSE notes || char(10) || char(10) || agent_prompt END WHERE agent_prompt <> '';
    ALTER TABLE tasks DROP COLUMN agent_prompt;",
];

/// After the others, in the order of the due tasks as you arrange them.
const LAST: &str = "(SELECT COALESCE(MAX(due_position), 0) + 1 FROM tasks)";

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

/// The setting with the highest number a run ever had. Agents hand in by number, so none is given
/// out twice, even once the run that had it is gone.
pub(crate) const LAST_RUN: &str = "last_run";

/// `Store::start_run`, in a transaction that's already open. The run takes the message that waits for
/// it, so that the one after doesn't get it too. If the run before was given up on, this one is in its
/// place, and gets what that one was told as well.
pub(crate) fn begin_run(conn: &Connection, task_id: i64, model: &str) -> Result<Run> {
    let model = required(model, "The model")?;
    let before: Option<String> = sql(conn
        .query_row(
            "SELECT message FROM runs WHERE id = (SELECT MAX(id) FROM runs WHERE task_id = ?1) AND completed_at IS NULL",
            [task_id],
            |r| r.get(0),
        )
        .optional())?;
    let waiting: Option<String> = sql(conn.query_row("SELECT message FROM tasks WHERE id = ?1", [task_id], |r| r.get(0)).optional())?;
    let message = [before, waiting].into_iter().flatten().filter(|m| !m.is_empty()).collect::<Vec<_>>().join("\n\n");
    let started = conn.query_row(
        "INSERT INTO runs (id, task_id, model, started_at, message)
        SELECT 1 + MAX(
            COALESCE((SELECT MAX(id) FROM runs), 0),
            COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key = ?4), 0)
        ), id, ?2, ?3, ?5 FROM tasks WHERE id = ?1 RETURNING *",
        params![task_id, model, now_ms(), LAST_RUN, message],
        run_from_row,
    );
    let run = sql(started.optional())?.ok_or("That routine is gone")?;
    sql(conn.execute("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value", params![LAST_RUN, run.id.to_string()]))?;
    sql(conn.execute(&format!("UPDATE tasks SET due_position = {LAST}, message = '' WHERE id = ?1"), [task_id]))?;
    Ok(run)
}

/// The run that last wrote a task's memory, other than `except`, what it wrote and when.
fn last_memory(conn: &Connection, task_id: i64, except: Option<i64>) -> rusqlite::Result<Option<(i64, String, i64)>> {
    conn.query_row(
        "SELECT id, memory, completed_at FROM runs WHERE task_id = ?1 AND memory IS NOT NULL AND id IS NOT ?2 ORDER BY completed_at DESC, id DESC LIMIT 1",
        params![task_id, except],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .optional()
}

/// The memory as a run leaves it. If the run expired and another changed the memory before it was handed
/// in, which this one hasn't read, neither replaces the other, and the next run sorts it out.
fn memory_of(conn: &Connection, run: &Run, memory: &str) -> Result<String> {
    let memory = required(memory, "The memory")?;
    let length = memory.chars().count();
    if length > MEMORY_LIMIT {
        return Err(format!("The memory is {length} characters long, and {MEMORY_LIMIT} is the most it can be. Shorten it to what the next run needs, and hand in again."));
    }
    Ok(match sql(last_memory(conn, run.task_id, Some(run.id)))? {
        Some((other, _, at)) if run.completed_at.is_some_and(|done| (at, other) > (done, run.id)) => {
            return Err(format!("Run {other} has replaced the memory since, so this run's can't be changed anymore. Update it without --memory."));
        }
        Some((other, newer, at)) if at > run.started_at => {
            format!("{newer}\n\n---\n\nRun {} started before run {other} wrote the above, and was handed in after it. It left this:\n\n{memory}", run.id)
        }
        _ => memory,
    })
}

fn insert_suggestion(conn: &Connection, run_id: i64, new: &NewSuggestion) -> Result<Suggestion> {
    sql(conn.query_row(
        "INSERT INTO suggestions (run_id, title, description, priority) VALUES (?1, ?2, ?3, ?4) RETURNING *",
        params![run_id, required(&new.title, "A task's title")?, new.description.trim(), priority(new.priority)?],
        suggestion_from_row,
    ))
}

/// Refused rather than dropped, so that the agent can put what matters in the result.
fn allow_suggestions(conn: &Connection, task_id: i64, suggestions: &[NewSuggestion]) -> Result<()> {
    if !suggestions.is_empty() && sql(conn.query_row("SELECT no_suggestions FROM tasks WHERE id = ?1", [task_id], |r| r.get(0)))? {
        return Err("The user doesn't want suggested tasks from this routine. Hand in again without them.".into());
    }
    Ok(())
}

fn suggestions_of(conn: &Connection, run_id: i64) -> Result<Vec<Suggestion>> {
    let mut stmt = sql(conn.prepare("SELECT * FROM suggestions WHERE run_id = ?1 ORDER BY id"))?;
    let suggestions = sql(stmt.query_map([run_id], suggestion_from_row))?.collect();
    sql(suggestions)
}

/// A run with the names of its artifacts and its suggestions, which its row doesn't have.
fn with_output(conn: &Connection, mut run: Run) -> Result<Run> {
    let mut stmt = sql(conn.prepare("SELECT name FROM artifacts WHERE run_id = ?1 ORDER BY id"))?;
    run.artifacts = sql(sql(stmt.query_map([run.id], |r| r.get(0)))?.collect())?;
    run.suggestions = suggestions_of(conn, run.id)?;
    Ok(run)
}

pub struct Store {
    pub(crate) conn: Connection,
}

impl Store {
    pub fn open(workspace: i64) -> Result<Self> {
        Workspaces::open()?.store(workspace)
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
            );
            CREATE TABLE IF NOT EXISTS runs (
                id INTEGER PRIMARY KEY,
                task_id INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
                model TEXT NOT NULL,
                result TEXT NOT NULL DEFAULT '',
                started_at INTEGER NOT NULL,
                completed_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS artifacts (
                id INTEGER PRIMARY KEY,
                run_id INTEGER NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                content TEXT NOT NULL,
                UNIQUE (run_id, name)
            );
            CREATE TABLE IF NOT EXISTS suggestions (
                id INTEGER PRIMARY KEY,
                run_id INTEGER NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                priority INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS action_items (
                id INTEGER PRIMARY KEY,
                suggestion_id INTEGER UNIQUE REFERENCES suggestions (id) ON DELETE SET NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                priority INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                done_at INTEGER,
                ticket_name TEXT,
                ticket_url TEXT
            );",
        ))?;
        sql(upgrade(&conn))?;
        Ok(Self { conn })
    }

    /// Everything, in the order it was created, and topics and groups in the order they were put in.
    pub fn board(&self) -> Result<Board> {
        fn all<T>(conn: &Connection, table: &str, order: &str, from_row: fn(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
            let mut stmt = sql(conn.prepare(&format!("SELECT * FROM {table} ORDER BY {order}")))?;
            let rows = sql(stmt.query_map([], from_row))?;
            sql(rows.collect())
        }
        // Without what's in them, which can be a lot.
        let mut names: HashMap<i64, Vec<String>> = HashMap::new();
        let mut stmt = sql(self.conn.prepare("SELECT run_id, name FROM artifacts ORDER BY id"))?;
        for row in sql(stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?))))? {
            let (run, name) = sql(row)?;
            names.entry(run).or_default().push(name);
        }
        let mut suggested: HashMap<i64, Vec<Suggestion>> = HashMap::new();
        for (run, suggestion) in all(&self.conn, "suggestions", "id", |row| Ok((row.get("run_id")?, suggestion_from_row(row)?)))? {
            suggested.entry(run).or_default().push(suggestion);
        }
        let mut runs = all(&self.conn, "runs", "id DESC", run_from_row)?;
        for run in &mut runs {
            run.artifacts = names.remove(&run.id).unwrap_or_default();
            run.suggestions = suggested.remove(&run.id).unwrap_or_default();
        }
        Ok(Board {
            runs,
            action_items: all(&self.conn, "action_items", "id", action_item_from_row)?,
            spaces: all(&self.conn, "spaces", "position, id", space_from_row)?,
            groups: all(&self.conn, "task_groups", "position, id", group_from_row)?,
            tasks: all(&self.conn, "tasks", "id", task_from_row)?,
            notes: all(&self.conn, "notes", "id", note_from_row)?,
            settings: self.settings()?,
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
                "INSERT INTO spaces (name, question, color, created_at, position)
                VALUES (?1, ?2, ?3, ?4, (SELECT ifnull(max(position), 0) + 1 FROM spaces)) RETURNING *",
                params![name, question, color, now_ms()],
                space_from_row,
            ),
        };
        sql(saved.optional())?.ok_or_else(|| "That topic is gone".into())
    }

    /// Puts a topic before the topic `before`, or after them all.
    pub fn move_space(&self, id: i64, before: Option<i64>) -> Result<()> {
        // Dropped without a commit, it undoes everything.
        let tx = sql(self.conn.unchecked_transaction())?;
        let mut order: Vec<i64> = {
            let mut stmt = sql(tx.prepare("SELECT id FROM spaces ORDER BY position, id"))?;
            let rows = sql(stmt.query_map([], |r| r.get(0)))?;
            sql(rows.collect())?
        };
        let from = order.iter().position(|&space| space == id).ok_or("That topic is gone")?;
        order.remove(from);
        let at = match before {
            Some(before) => order.iter().position(|&space| space == before).ok_or("The topic it goes before is gone")?,
            None => order.len(),
        };
        order.insert(at, id);
        for (position, space) in (1i64..).zip(order) {
            sql(tx.execute("UPDATE spaces SET position = ?2 WHERE id = ?1", [space, position]))?;
        }
        sql(tx.commit())
    }

    /// Puts problem spaces and notes somewhere on the board: all of them, or none. What's gone is skipped.
    pub fn arrange(&self, spaces: &[Position], notes: &[Position]) -> Result<()> {
        let tx = sql(self.conn.unchecked_transaction())?;
        for (table, positions) in [("spaces", spaces), ("notes", notes)] {
            for to in positions {
                sql(tx.execute(&format!("UPDATE {table} SET x = ?2, y = ?3 WHERE id = ?1"), [to.id, to.x, to.y]))?;
            }
        }
        sql(tx.commit())
    }

    /// Creates a note at `x`, `y`, or changes the one with `id` (which stays where it is: see `arrange`).
    /// It can be empty, as it is until something is written in it.
    pub fn save_note(&self, id: Option<i64>, text: &str, color: &str, x: i64, y: i64, width: i64) -> Result<Note> {
        let text = text.trim();
        let saved = match id {
            Some(id) => self.conn.query_row("UPDATE notes SET text = ?2, color = ?3, width = ?4 WHERE id = ?1 RETURNING *", params![id, text, color, width], note_from_row),
            None => self.conn.query_row(
                "INSERT INTO notes (text, color, x, y, width, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING *",
                params![text, color, x, y, width, now_ms()],
                note_from_row,
            ),
        };
        sql(saved.optional())?.ok_or_else(|| "That note is gone".into())
    }

    pub fn delete_note(&self, id: i64) -> Result<()> {
        sql(self.conn.execute("DELETE FROM notes WHERE id = ?1", [id])).map(|_| ())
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
        let (title, notes) = (required(title, "The routine")?, notes.trim());
        if let Some(group) = group_id {
            let of: Option<i64> =
                sql(self.conn.query_row("SELECT space_id FROM task_groups WHERE id = ?1", [group], |r| r.get(0)).optional())?;
            if of != Some(space_id) {
                return Err("That group isn't in this topic".into());
            }
        }
        let saved = match id {
            Some(id) => self.conn.query_row(
                "UPDATE tasks SET space_id = ?2, group_id = ?3, title = ?4, notes = ?5 WHERE id = ?1 RETURNING *",
                params![id, space_id, group_id, title, notes],
                task_from_row,
            ),
            None => self.conn.query_row(
                &format!("INSERT INTO tasks (space_id, group_id, title, notes, created_at, due_position) VALUES (?1, ?2, ?3, ?4, ?5, {LAST}) RETURNING *"),
                params![space_id, group_id, title, notes, now_ms()],
                task_from_row,
            ),
        };
        sql(saved.optional())?.ok_or_else(|| "That routine is gone".into())
    }

    /// Gives a task times of its own, or with `None` puts it in the queue, after the others there. Times
    /// that passed before it had this schedule aren't made up for.
    pub fn set_task_schedule(&self, id: i64, schedule: Option<&Schedule>) -> Result<Task> {
        let schedule = schedule.map(Schedule::checked).transpose()?;
        let text = schedule.map(|s| serde_json::to_string(&s)).transpose().map_err(|e| e.to_string())?;
        let saved = self.conn.query_row(
            &format!(
                "UPDATE tasks SET schedule = ?2,
                scheduled_at = CASE WHEN ?2 IS NULL THEN NULL WHEN schedule IS ?2 THEN scheduled_at ELSE ?3 END,
                due_position = CASE WHEN schedule IS NOT NULL AND ?2 IS NULL THEN {LAST} ELSE due_position END WHERE id = ?1 RETURNING *"
            ),
            params![id, text, now_ms()],
            task_from_row,
        );
        sql(saved.optional())?.ok_or_else(|| "That routine is gone".into())
    }

    /// Keeps a task from agents, or gives it back to them. A run in progress can still be handed in. The
    /// scheduled times that passed meanwhile aren't made up for.
    pub fn set_task_disabled(&self, id: i64, disabled: bool) -> Result<Task> {
        let saved = self.conn.query_row(
            "UPDATE tasks SET scheduled_at = CASE WHEN schedule IS NOT NULL AND disabled AND NOT ?2 THEN ?3 ELSE scheduled_at END, disabled = ?2
            WHERE id = ?1 RETURNING *",
            params![id, disabled, now_ms()],
            task_from_row,
        );
        sql(saved.optional())?.ok_or_else(|| "That routine is gone".into())
    }

    /// Has a task's runs suggest no tasks, or lets them again. What they suggested so far stays.
    pub fn set_task_no_suggestions(&self, id: i64, no_suggestions: bool) -> Result<Task> {
        let saved = self.conn.query_row("UPDATE tasks SET no_suggestions = ?2 WHERE id = ?1 RETURNING *", params![id, no_suggestions], task_from_row);
        sql(saved.optional())?.ok_or_else(|| "That routine is gone".into())
    }

    /// Keeps what to tell a task's next run, in place of what there was. Apart from `save_task`, so that
    /// changing something else doesn't bring back a message that a run took meanwhile.
    pub fn set_task_message(&self, id: i64, message: &str) -> Result<Task> {
        let saved = self.conn.query_row("UPDATE tasks SET message = ?2 WHERE id = ?1 RETURNING *", params![id, message.trim()], task_from_row);
        sql(saved.optional())?.ok_or_else(|| "That routine is gone".into())
    }

    /// Starts a run of a task by `model`. Among the due tasks in your own order, it then comes last, as
    /// in a queue: otherwise the one on top would be run again and again.
    pub fn start_run(&self, task_id: i64, model: &str) -> Result<Run> {
        let tx = sql(self.conn.unchecked_transaction())?;
        let run = begin_run(&tx, task_id, model)?;
        sql(tx.commit())?;
        Ok(run)
    }

    /// What a task's runs know from the ones before: what the last one to write any left. Each that
    /// writes it replaces all of it, so that it can also drop what no longer matters.
    pub fn memory(&self, task_id: i64) -> Result<Option<String>> {
        Ok(sql(last_memory(&self.conn, task_id, None))?.map(|(_, memory, _)| memory))
    }

    /// Completes a run with what came out of it: all of it, or nothing if any of it can't be kept.
    /// Without `memory`, the task's stays as it is.
    pub fn complete_run(&self, id: i64, result: &str, artifacts: &[Artifact], suggestions: &[NewSuggestion], memory: Option<&str>) -> Result<Run> {
        let result = required(result, "The result")?;
        // Dropped without a commit, it undoes everything.
        let tx = sql(Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate))?;
        let open = sql(tx.query_row("SELECT * FROM runs WHERE id = ?1 AND completed_at IS NULL", [id], run_from_row).optional())?.ok_or("That run is gone or already completed")?;
        let memory = memory.map(|m| memory_of(&tx, &open, m)).transpose()?;
        let completed = tx.query_row(
            "UPDATE runs SET result = ?2, completed_at = ?3, memory = ?4 WHERE id = ?1 AND completed_at IS NULL RETURNING *",
            params![id, result, now_ms(), memory],
            run_from_row,
        );
        let mut run = sql(completed.optional())?.ok_or("That run is gone or already completed")?;
        for Artifact { name, content } in artifacts {
            let name = artifact_name(name)?;
            sql(tx.execute("INSERT INTO artifacts (run_id, name, content) VALUES (?1, ?2, ?3)", params![id, name, content]))?;
            run.artifacts.push(name);
        }
        allow_suggestions(&tx, run.task_id, suggestions)?;
        for new in suggestions {
            run.suggestions.push(insert_suggestion(&tx, id, new)?);
        }
        sql(tx.commit())?;
        Ok(run)
    }

    /// Changes what came out of a run that's completed: all of what's given, or nothing if any of it can't
    /// be kept. What isn't given stays, and so does whether you reviewed it.
    /// An artifact replaces the one with its name. Suggestions replace those there were, except that one
    /// you made an action item of stays, and one with the same title is changed rather than replaced.
    pub fn update_run(&self, id: i64, result: Option<&str>, artifacts: &[Artifact], suggestions: Option<&[NewSuggestion]>, memory: Option<&str>) -> Result<Run> {
        let result = result.map(|r| required(r, "The result")).transpose()?;
        let tx = sql(Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate))?;
        let run = sql(tx.query_row("SELECT * FROM runs WHERE id = ?1 AND completed_at IS NOT NULL", [id], run_from_row).optional())?.ok_or(NO_RESULT)?;
        let memory = memory.map(|m| memory_of(&tx, &run, m)).transpose()?;
        sql(tx.execute("UPDATE runs SET result = COALESCE(?2, result), memory = COALESCE(?3, memory) WHERE id = ?1", params![id, result, memory]))?;
        let mut names = HashSet::new();
        for Artifact { name, content } in artifacts {
            let name = artifact_name(name)?;
            sql(tx.execute(
                "INSERT INTO artifacts (run_id, name, content) VALUES (?1, ?2, ?3) ON CONFLICT (run_id, name) DO UPDATE SET content = excluded.content",
                params![id, name, content],
            ))?;
            if !names.insert(name.clone()) {
                return Err(format!("There are two artifacts called “{name}”"));
            }
        }
        if let Some(suggestions) = suggestions {
            allow_suggestions(&tx, run.task_id, suggestions)?;
            let mut before = suggestions_of(&tx, id)?;
            for new in suggestions {
                match before.iter().position(|old| old.title == new.title.trim()) {
                    Some(at) => {
                        let old = before.remove(at);
                        sql(tx.execute("UPDATE suggestions SET description = ?2, priority = ?3 WHERE id = ?1", params![old.id, new.description.trim(), priority(new.priority)?]))?;
                    }
                    None => {
                        insert_suggestion(&tx, id, new)?;
                    }
                }
            }
            for old in before {
                sql(tx.execute("DELETE FROM suggestions WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM action_items WHERE suggestion_id = ?1)", [old.id]))?;
            }
        }
        let run = sql(tx.query_row("SELECT * FROM runs WHERE id = ?1", [id], run_from_row))?;
        let run = with_output(&tx, run)?;
        sql(tx.commit())?;
        Ok(run)
    }

    /// Marks what came out of a run as looked at, or not. A run in progress has nothing to look at yet.
    pub fn set_run_reviewed(&self, id: i64, reviewed: bool) -> Result<Run> {
        let reviewed = sql(self
            .conn
            .query_row(
                "UPDATE runs SET reviewed_at = ?2 WHERE id = ?1 AND completed_at IS NOT NULL RETURNING *",
                params![id, reviewed.then(now_ms)],
                run_from_row,
            )
            .optional())?;
        // What it's shown with stays as it was.
        with_output(&self.conn, reviewed.ok_or(NO_RESULT)?)
    }

    /// How many runs were handed in and not yet reviewed.
    pub fn to_review(&self) -> Result<i64> {
        sql(self.conn.query_row("SELECT COUNT(*) FROM runs WHERE completed_at IS NOT NULL AND reviewed_at IS NULL", [], |r| r.get(0)))
    }

    /// Marks what came out of a run as useful, or not. A run in progress has nothing to judge yet.
    pub fn set_run_useful(&self, id: i64, useful: bool) -> Result<()> {
        if sql(self.conn.execute("UPDATE runs SET useful = ?2 WHERE id = ?1 AND completed_at IS NOT NULL", params![id, useful]))? == 0 {
            return Err(NO_RESULT.into());
        }
        Ok(())
    }

    /// What's in one of a run's artifacts, if it has it.
    pub fn artifact(&self, run_id: i64, name: &str) -> Result<Option<String>> {
        sql(self
            .conn
            .query_row("SELECT content FROM artifacts WHERE run_id = ?1 AND name = ?2", params![run_id, name], |r| r.get(0))
            .optional())
    }

    /// Creates an action item, or changes the one with `id`.
    pub fn save_action_item(&self, id: Option<i64>, title: &str, description: &str, of: i64) -> Result<ActionItem> {
        let (title, description, priority) = (required(title, "The title")?, description.trim(), priority(of)?);
        let saved = match id {
            Some(id) => self.conn.query_row(
                "UPDATE action_items SET title = ?2, description = ?3, priority = ?4 WHERE id = ?1 RETURNING *",
                params![id, title, description, priority],
                action_item_from_row,
            ),
            None => self.conn.query_row(
                "INSERT INTO action_items (title, description, priority, created_at) VALUES (?1, ?2, ?3, ?4) RETURNING *",
                params![title, description, priority, now_ms()],
                action_item_from_row,
            ),
        };
        sql(saved.optional())?.ok_or_else(|| GONE.into())
    }

    /// Makes an action item of a suggestion, which can be done once.
    pub fn add_suggestion(&self, id: i64) -> Result<ActionItem> {
        let added = self.conn.query_row(
            "INSERT INTO action_items (suggestion_id, title, description, priority, created_at)
            SELECT id, title, description, priority, ?2 FROM suggestions WHERE id = ?1
            ON CONFLICT (suggestion_id) DO NOTHING RETURNING *",
            params![id, now_ms()],
            action_item_from_row,
        );
        sql(added.optional())?.ok_or_else(|| "That suggestion is gone or already a task".into())
    }

    /// Says how far an action item is. Saying it again keeps the time it was first said.
    pub fn set_action_item_progress(&self, id: i64, progress: Progress) -> Result<ActionItem> {
        let item = self.action_item(id)?;
        let (started_at, done_at) = match progress {
            Progress::ToDo => (None, None),
            Progress::InProgress => (item.started_at.or_else(|| Some(now_ms())), None),
            Progress::Done => (item.started_at, item.done_at.or_else(|| Some(now_ms()))),
        };
        let saved = self.conn.query_row(
            "UPDATE action_items SET started_at = ?2, done_at = ?3 WHERE id = ?1 RETURNING *",
            params![id, started_at, done_at],
            action_item_from_row,
        );
        sql(saved.optional())?.ok_or_else(|| GONE.into())
    }

    pub fn action_item(&self, id: i64) -> Result<ActionItem> {
        let found = self.conn.query_row("SELECT * FROM action_items WHERE id = ?1", [id], action_item_from_row);
        sql(found.optional())?.ok_or_else(|| GONE.into())
    }

    /// Keeps which labels an action item's ticket gets.
    pub fn set_action_item_labels(&self, id: i64, labels: &[Label]) -> Result<ActionItem> {
        let labels = serde_json::to_string(labels).map_err(|e| e.to_string())?;
        let saved = self.conn.query_row("UPDATE action_items SET labels = ?2 WHERE id = ?1 RETURNING *", params![id, labels], action_item_from_row);
        sql(saved.optional())?.ok_or_else(|| GONE.into())
    }

    /// Keeps which ticket an action item became.
    pub fn set_ticket(&self, id: i64, ticket: &Ticket) -> Result<ActionItem> {
        let saved = self.conn.query_row(
            "UPDATE action_items SET ticket_name = ?2, ticket_url = ?3 WHERE id = ?1 RETURNING *",
            params![id, ticket.name, ticket.url],
            action_item_from_row,
        );
        sql(saved.optional())?.ok_or_else(|| GONE.into())
    }

    /// Deletes an action item. What it was made from stays a suggestion, which can be added again.
    pub fn delete_action_item(&self, id: i64) -> Result<()> {
        sql(self.conn.execute("DELETE FROM action_items WHERE id = ?1", [id])).map(|_| ())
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

/// Tells the app when a workspace's data changes from outside, as when an agent hands in a run with
/// `roshi`, and which one's. The app's own changes count too, which only makes it read again what it has.
pub fn watch(app: tauri::AppHandle) {
    use tauri::Emitter;
    std::thread::spawn(move || {
        let Ok(workspaces) = Workspaces::open() else { return };
        // It changes when another connection writes.
        let version = |store: &Store| store.conn.pragma_query_value(None, "data_version", |r| r.get::<_, i64>(0)).ok();
        let mut watched: HashMap<i64, (Store, Option<i64>)> = HashMap::new();
        loop {
            if let Ok(ids) = workspaces.ids() {
                watched.retain(|id, _| ids.contains(id));
                for id in ids {
                    if let Some((store, seen)) = watched.get_mut(&id) {
                        let now = version(store);
                        if now != *seen {
                            *seen = now;
                            let _ = app.emit("board-changed", id);
                        }
                    } else if let Ok(store) = workspaces.store(id) {
                        let seen = version(&store);
                        watched.insert(id, (store, seen));
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(1));
        }
    });
}

/// Runs work on a workspace's database off the main thread.
pub async fn with_store<T: Send + 'static>(workspace: i64, f: impl FnOnce(Store) -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || f(Store::open(workspace)?)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn load_board(workspace: i64) -> Result<Board> {
    with_store(workspace, |s| s.board()).await
}

#[tauri::command]
pub async fn save_space(workspace: i64, id: Option<i64>, name: String, question: String, color: String) -> Result<Space> {
    with_store(workspace, move |s| s.save_space(id, &name, &question, &color)).await
}

#[tauri::command]
pub async fn delete_space(workspace: i64, id: i64) -> Result<()> {
    with_store(workspace, move |s| s.delete_space(id)).await
}

#[tauri::command]
pub async fn arrange(workspace: i64, spaces: Vec<Position>, notes: Vec<Position>) -> Result<()> {
    with_store(workspace, move |s| s.arrange(&spaces, &notes)).await
}

#[tauri::command]
pub async fn save_note(workspace: i64, id: Option<i64>, text: String, color: String, x: i64, y: i64, width: i64) -> Result<Note> {
    with_store(workspace, move |s| s.save_note(id, &text, &color, x, y, width)).await
}

#[tauri::command]
pub async fn delete_note(workspace: i64, id: i64) -> Result<()> {
    with_store(workspace, move |s| s.delete_note(id)).await
}

#[tauri::command]
pub async fn save_group(workspace: i64, id: Option<i64>, space_id: i64, name: String, icon: String, color: String) -> Result<Group> {
    with_store(workspace, move |s| s.save_group(id, space_id, &name, &icon, &color)).await
}

#[tauri::command]
pub async fn move_space(workspace: i64, id: i64, before: Option<i64>) -> Result<()> {
    with_store(workspace, move |s| s.move_space(id, before)).await
}

#[tauri::command]
pub async fn move_group(workspace: i64, id: i64, space_id: i64, before: Option<i64>) -> Result<()> {
    with_store(workspace, move |s| s.move_group(id, space_id, before)).await
}

#[tauri::command]
pub async fn delete_group(workspace: i64, id: i64) -> Result<()> {
    with_store(workspace, move |s| s.delete_group(id)).await
}

#[tauri::command]
pub async fn save_task(workspace: i64, id: Option<i64>, space_id: i64, group_id: Option<i64>, title: String, notes: String) -> Result<Task> {
    with_store(workspace, move |s| s.save_task(id, space_id, group_id, &title, &notes)).await
}

#[tauri::command]
pub async fn set_task_schedule(workspace: i64, id: i64, schedule: Option<Schedule>) -> Result<Task> {
    with_store(workspace, move |s| s.set_task_schedule(id, schedule.as_ref())).await
}

#[tauri::command]
pub async fn set_task_message(workspace: i64, id: i64, message: String) -> Result<Task> {
    with_store(workspace, move |s| s.set_task_message(id, &message)).await
}

#[tauri::command]
pub async fn set_task_disabled(workspace: i64, id: i64, disabled: bool) -> Result<Task> {
    with_store(workspace, move |s| s.set_task_disabled(id, disabled)).await
}

#[tauri::command]
pub async fn set_task_no_suggestions(workspace: i64, id: i64, no_suggestions: bool) -> Result<Task> {
    with_store(workspace, move |s| s.set_task_no_suggestions(id, no_suggestions)).await
}

#[tauri::command]
pub async fn delete_task(workspace: i64, id: i64) -> Result<()> {
    with_store(workspace, move |s| s.delete_task(id)).await
}

#[tauri::command]
pub async fn start_run(workspace: i64, task_id: i64, model: String) -> Result<Run> {
    with_store(workspace, move |s| s.start_run(task_id, &model)).await
}

#[tauri::command]
pub async fn complete_run(workspace: i64, id: i64, result: String, artifacts: Vec<Artifact>, suggestions: Vec<NewSuggestion>, memory: Option<String>) -> Result<Run> {
    with_store(workspace, move |s| s.complete_run(id, &result, &artifacts, &suggestions, memory.as_deref())).await
}

#[tauri::command]
pub async fn set_run_reviewed(workspace: i64, id: i64, reviewed: bool) -> Result<Run> {
    with_store(workspace, move |s| s.set_run_reviewed(id, reviewed)).await
}

#[tauri::command]
pub async fn set_run_useful(workspace: i64, id: i64, useful: bool) -> Result<()> {
    with_store(workspace, move |s| s.set_run_useful(id, useful)).await
}

#[tauri::command]
pub async fn save_action_item(workspace: i64, id: Option<i64>, title: String, description: String, priority: i64) -> Result<ActionItem> {
    with_store(workspace, move |s| s.save_action_item(id, &title, &description, priority)).await
}

#[tauri::command]
pub async fn add_suggestion(workspace: i64, id: i64) -> Result<ActionItem> {
    with_store(workspace, move |s| s.add_suggestion(id)).await
}

#[tauri::command]
pub async fn set_action_item_progress(workspace: i64, id: i64, progress: Progress) -> Result<ActionItem> {
    with_store(workspace, move |s| s.set_action_item_progress(id, progress)).await
}

#[tauri::command]
pub async fn set_action_item_labels(workspace: i64, id: i64, labels: Vec<Label>) -> Result<ActionItem> {
    with_store(workspace, move |s| s.set_action_item_labels(id, &labels)).await
}

#[tauri::command]
pub async fn delete_action_item(workspace: i64, id: i64) -> Result<()> {
    with_store(workspace, move |s| s.delete_action_item(id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const DB_FILE: &str = "roshi.db";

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
        store.save_task(Some(task.id), space.id, Some(group.id), "Watch 30 sessions", " First orders only\n\nThen count. ").unwrap();
        store.save_space(Some(space.id), "Payment", "", "pink").unwrap();
        store.save_group(Some(group.id), space.id, "Recordings", "video", "blue").unwrap();
        drop(store);

        let board = Store::open_at(&dir.join(DB_FILE)).unwrap().board().unwrap();
        assert_eq!((board.spaces[0].name.as_str(), board.groups[0].name.as_str()), ("Payment", "Recordings"));
        assert_eq!((board.spaces[0].color.as_str(), board.groups[0].icon.as_str(), board.groups[0].color.as_str()), ("pink", "video", "blue"));
        let saved = &board.tasks[0];
        assert_eq!((saved.group_id, saved.title.as_str(), saved.notes.as_str()), (Some(group.id), "Watch 30 sessions", "First orders only\n\nThen count."));
        assert_eq!(board.tasks.len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn what_is_put_somewhere_stays_there() {
        let (dir, store) = fixture("arranges");
        let (a, b) = (store.save_space(None, "A", "", "gray").unwrap(), store.save_space(None, "B", "", "gray").unwrap());
        assert_eq!((a.x, a.y), (None, None));
        let note = store.save_note(None, "", "amber", 5, -6, 220).unwrap();
        store.arrange(&[Position { id: a.id, x: -40, y: 80 }], &[Position { id: note.id, x: 7, y: 8 }, Position { id: 999, x: 0, y: 0 }]).unwrap();
        // Writing in them doesn't move them.
        store.save_space(Some(a.id), "A!", "", "blue").unwrap();
        store.save_note(Some(note.id), " Look here ", "pink", 0, 0, 340).unwrap();
        let board = store.board().unwrap();
        assert_eq!((board.spaces[0].x, board.spaces[0].y, board.spaces[1].x), (Some(-40), Some(80), b.x));
        let saved = &board.notes[0];
        assert_eq!((saved.text.as_str(), saved.color.as_str(), saved.x, saved.y, saved.width), ("Look here", "pink", 7, 8, 340));
        store.delete_note(note.id).unwrap();
        assert!(store.board().unwrap().notes.is_empty());
        assert!(store.save_note(Some(note.id), "x", "pink", 0, 0, 220).is_err());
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
        assert_eq!(board.spaces, [Space { id: 1, name: "Activation".into(), question: "Why?".into(), color: "gray".into(), x: None, y: None }]);
        assert_eq!(board.groups, [Group { id: 1, space_id: 1, name: "Sessions".into(), icon: "layers".into(), color: "gray".into() }]);
        assert_eq!((board.tasks.len(), board.tasks[0].group_id, board.tasks[0].notes.as_str()), (1, Some(1), "Ten"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn topics_stay_in_the_order_they_are_put_in() {
        let (dir, store) = fixture("topic-order");
        let space = |name| store.save_space(None, name, "", "gray").unwrap().id;
        let (a, b, c) = (space("A"), space("B"), space("C"));
        let order = || store.board().unwrap().spaces.iter().map(|s| s.id).collect::<Vec<_>>();
        store.move_space(c, Some(a)).unwrap();
        assert_eq!(order(), [c, a, b]);
        store.move_space(c, None).unwrap();
        assert_eq!(order(), [a, b, c]);
        store.move_space(b, Some(a)).unwrap();
        // A new one goes last, however the others were moved.
        let d = space("D");
        assert_eq!(order(), [b, a, c, d]);

        // Nothing moves if it can't go there.
        assert!(store.move_space(d, Some(999)).is_err());
        assert!(store.move_space(d, Some(d)).is_err());
        assert!(store.move_space(999, None).is_err());
        assert_eq!(order(), [b, a, c, d]);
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
        store.conn.execute_batch("ALTER TABLE task_groups DROP COLUMN position; ALTER TABLE tasks DROP COLUMN due_position; ALTER TABLE tasks DROP COLUMN schedule; ALTER TABLE tasks DROP COLUMN scheduled_at; ALTER TABLE tasks DROP COLUMN disabled; ALTER TABLE tasks DROP COLUMN message; ALTER TABLE tasks DROP COLUMN no_suggestions; ALTER TABLE spaces DROP COLUMN x; ALTER TABLE spaces DROP COLUMN y; ALTER TABLE spaces DROP COLUMN position; DROP TABLE notes; DROP TABLE settings; DROP TABLE revisions; ALTER TABLE runs DROP COLUMN reviewed_at; ALTER TABLE runs DROP COLUMN useful; ALTER TABLE runs DROP COLUMN memory; ALTER TABLE runs DROP COLUMN message; ALTER TABLE action_items DROP COLUMN labels; ALTER TABLE action_items DROP COLUMN started_at; PRAGMA user_version = 1;").unwrap();
        drop(store);
        let board = Store::open_at(&dir.join(DB_FILE)).unwrap().board().unwrap();
        assert_eq!(board.groups.iter().map(|g| (g.name.as_str(), g.color.as_str())).collect::<Vec<_>>(), [("1", "blue"), ("2", "blue")]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn instructions_become_part_of_the_description() {
        let (dir, store) = fixture("instructions");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        for (title, notes) in [("Both", "Why"), ("Instructions", ""), ("Description", "Why"), ("Neither", "")] {
            store.save_task(None, space, None, title, notes).unwrap();
        }
        // As the version before left it.
        store.conn.execute_batch("ALTER TABLE tasks ADD COLUMN agent_prompt TEXT NOT NULL DEFAULT ''; UPDATE tasks SET agent_prompt = 'How' WHERE title IN ('Both', 'Instructions'); PRAGMA user_version = 17;").unwrap();
        drop(store);
        for _ in 0..2 {
            let board = Store::open_at(&dir.join(DB_FILE)).unwrap().board().unwrap();
            assert_eq!(board.tasks.iter().map(|t| t.notes.as_str()).collect::<Vec<_>>(), ["Why\n\nHow", "How", "Why", ""]);
        }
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

    #[test]
    fn a_run_is_in_progress_until_it_has_a_result() {
        let (dir, store) = fixture("runs");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = store.save_task(None, space, None, "Count", "").unwrap().id;
        let html = |name: &str| Artifact { name: name.into(), content: format!("<h1>{name}</h1>") };

        let first = store.start_run(task, "claude-opus-5-5").unwrap();
        assert_eq!((first.task_id, first.model.as_str(), first.result.as_str(), first.completed_at), (task, "claude-opus-5-5", "", None));
        let second = store.start_run(task, "claude-haiku-5-5").unwrap();
        let done = store.complete_run(first.id, " 12 of 40 ", &[html("index.html"), html("By day.html")], &[], None).unwrap();
        assert!(done.completed_at.unwrap() >= done.started_at);
        assert_eq!((done.result.as_str(), done.artifacts.as_slice()), ("12 of 40", ["index.html".to_string(), "By day.html".to_string()].as_slice()));
        // The latest first, as they were left.
        assert_eq!(store.board().unwrap().runs, [second.clone(), done]);
        assert_eq!(store.artifact(first.id, "By day.html").unwrap().unwrap(), "<h1>By day.html</h1>");
        assert_eq!(store.artifact(second.id, "index.html").unwrap(), None);

        // What can't be kept as a whole leaves the run in progress.
        assert!(store.complete_run(first.id, "Again", &[], &[], None).is_err());
        assert!(store.complete_run(second.id, " ", &[], &[], None).is_err());
        for bad in [vec![html("index.html"), html("index.html")], vec![html("../index.html")], vec![html("notes.txt")]] {
            assert!(store.complete_run(second.id, "Done", &bad, &[], None).is_err());
        }
        assert_eq!(store.board().unwrap().runs[0], second);
        assert!(store.start_run(999, "claude-opus-5-5").is_err());
        assert!(store.start_run(task, " ").is_err());

        // A task takes its history along.
        store.delete_task(task).unwrap();
        assert!(store.board().unwrap().runs.is_empty());
        assert_eq!(store.artifact(first.id, "index.html").unwrap(), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_run_leaves_a_memory_for_the_next() {
        let (dir, store) = fixture("memory");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = |title| store.save_task(None, space, None, title, "").unwrap().id;
        let (watch, other) = (task("Watch"), task("Other"));
        let start = || store.start_run(watch, "m").unwrap().id;
        let left = || store.memory(watch).unwrap();
        assert_eq!(left(), None);
        assert_eq!(store.complete_run(start(), "Done", &[], &[], Some(" Watched: s1 ")).unwrap().memory.as_deref(), Some("Watched: s1"));
        assert_eq!((left().as_deref(), store.memory(other).unwrap()), (Some("Watched: s1"), None));

        // One that leaves none keeps it, and one that does replaces it.
        store.complete_run(start(), "Done", &[], &[], None).unwrap();
        assert_eq!(left().unwrap(), "Watched: s1");
        store.complete_run(start(), "Done", &[], &[], Some("Watched: s1, s2")).unwrap();
        assert_eq!(left().unwrap(), "Watched: s1, s2");

        // Nothing is lost to a file that's empty or too long.
        let run = start();
        assert!(store.complete_run(run, "Done", &[], &[], Some(" ")).is_err());
        assert!(store.complete_run(run, "Done", &[], &[], Some(&"é".repeat(MEMORY_LIMIT + 1))).unwrap_err().contains("20001"));
        assert!(store.run(run).unwrap().completed_at.is_none());
        assert_eq!(left().unwrap(), "Watched: s1, s2");

        // Nor to a run that hasn't read what another wrote meanwhile.
        store.conn.execute("UPDATE runs SET started_at = 0 WHERE id = ?1", [run]).unwrap();
        store.complete_run(run, "Late", &[], &[], Some("Watched: s1, s3")).unwrap();
        let both = left().unwrap();
        assert!(both.starts_with("Watched: s1, s2\n") && both.ends_with("\nWatched: s1, s3"), "{both}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_report_can_be_updated() {
        let (dir, store) = fixture("update");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = store.save_task(None, space, None, "Count", "").unwrap().id;
        let html = |name: &str, content: &str| Artifact { name: name.into(), content: content.into() };
        let new = |title: &str, description: &str, priority| NewSuggestion { title: title.into(), description: description.into(), priority };
        let titles = |run: &Run| run.suggestions.iter().map(|s| s.title.clone()).collect::<Vec<_>>();
        let run = store.start_run(task, "m").unwrap().id;
        assert!(store.update_run(run, Some("Too early"), &[], None, None).is_err());
        let done = store.complete_run(run, "12 of 40", &[html("a.html", "1"), html("b.html", "1")], &[new("Fix it", "", 1), new("Look", "", 0), new("Drop", "", 0)], Some("s1")).unwrap();
        let reviewed = store.set_run_reviewed(run, true).unwrap();
        let item = store.add_suggestion(done.suggestions[0].id).unwrap();

        // Only what's given changes.
        let updated = store.update_run(run, Some(" 13 of 40 "), &[], None, None).unwrap();
        assert_eq!(updated, Run { result: "13 of 40".into(), ..reviewed });
        let updated = store.update_run(run, None, &[html("b.html", "2"), html("c.html", "1")], None, Some("s1, s2")).unwrap();
        assert_eq!((updated.result.as_str(), updated.artifacts.join(" ").as_str()), ("13 of 40", "a.html b.html c.html"));
        assert_eq!((store.artifact(run, "a.html").unwrap().unwrap(), store.artifact(run, "b.html").unwrap().unwrap()), ("1".into(), "2".into()));
        assert_eq!(store.memory(task).unwrap().unwrap(), "s1, s2");

        // The one that became a task stays, and so does which task that is.
        let updated = store.update_run(run, None, &[], Some(&[new("Look", "Closely", 2), new("Ask", "", 0)]), None).unwrap();
        assert_eq!(titles(&updated), ["Fix it", "Look", "Ask"]);
        assert_eq!((updated.suggestions[1].id, updated.suggestions[1].description.as_str(), updated.suggestions[1].priority), (done.suggestions[1].id, "Closely", 2));
        let updated = store.update_run(run, None, &[], Some(&[new("Fix it", "Now", 1)]), None).unwrap();
        assert_eq!((titles(&updated), updated.suggestions[0].id), (vec!["Fix it".to_string()], done.suggestions[0].id));
        assert_eq!(store.board().unwrap().action_items, [item]);

        // All of it or nothing.
        assert!(store.update_run(run, Some("No"), &[html("d.html", ""), html("d.html", "")], None, None).is_err());
        assert!(store.update_run(run, Some("No"), &[], Some(&[new("Ask", "", 9)]), None).is_err());
        assert!(store.update_run(run, Some(" "), &[], None, None).is_err());
        assert_eq!(store.board().unwrap().runs, [updated]);
        store.set_task_no_suggestions(task, true).unwrap();
        assert!(store.update_run(run, None, &[], Some(&[new("Ask", "", 0)]), None).is_err());

        // A later run's memory isn't lost to an earlier one's.
        let later = store.start_run(task, "m").unwrap().id;
        store.complete_run(later, "Done", &[], &[], Some("s1, s2, s3")).unwrap();
        assert!(store.update_run(run, Some("No"), &[], None, Some("s1")).unwrap_err().contains("--memory"));
        assert_eq!(store.memory(task).unwrap().unwrap(), "s1, s2, s3");
        assert_eq!(store.update_run(run, Some("14 of 40"), &[], None, None).unwrap().result, "14 of 40");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_routine_can_do_without_suggestions() {
        let (dir, store) = fixture("no-suggestions");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = store.save_task(None, space, None, "Plan meals", "").unwrap();
        assert!(!task.no_suggestions);
        let new = [NewSuggestion { title: "Buy rice".into(), description: String::new(), priority: 0 }];
        assert!(store.set_task_no_suggestions(task.id, true).unwrap().no_suggestions);
        // Changing something else leaves it.
        assert!(store.save_task(Some(task.id), space, None, "Plan dinners", "").unwrap().no_suggestions);

        // Refused as a whole, the run can be handed in again.
        let run = store.start_run(task.id, "m").unwrap().id;
        assert!(store.complete_run(run, "Done", &[], &new, None).unwrap_err().contains("without them"));
        store.complete_run(run, "Done", &[], &[], None).unwrap();

        store.set_task_no_suggestions(task.id, false).unwrap();
        let run = store.start_run(task.id, "m").unwrap().id;
        assert_eq!(store.complete_run(run, "Done", &[], &new, None).unwrap().suggestions.len(), 1);
        assert!(store.set_task_no_suggestions(999, true).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_suggestion_becomes_an_action_item_once() {
        let (dir, store) = fixture("actions");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = store.save_task(None, space, None, "Count", "").unwrap().id;
        let new = |title: &str, priority| NewSuggestion { title: title.into(), description: " Why ".into(), priority };

        // All of a run's suggestions are kept, or it stays in progress.
        let run = store.start_run(task, "claude-opus-5-5").unwrap().id;
        assert!(store.complete_run(run, "Done", &[], &[new("Fix it", 1), new("Not a priority", 5)], None).is_err());
        assert!(store.complete_run(run, "Done", &[], &[new(" ", 1)], None).is_err());
        let run = store.complete_run(run, "Done", &[], &[new("Fix it", 1), new("Look again", 0)], None).unwrap();
        assert_eq!(store.board().unwrap().runs, [run.clone()]);
        let suggestion = &run.suggestions[0];
        assert_eq!((suggestion.title.as_str(), suggestion.description.as_str(), suggestion.priority), ("Fix it", "Why", 1));

        let item = store.add_suggestion(suggestion.id).unwrap();
        assert_eq!((item.suggestion_id, item.title.as_str(), item.priority, item.done_at, &item.ticket), (Some(suggestion.id), "Fix it", 1, None, &None));
        assert!(store.add_suggestion(suggestion.id).is_err());
        assert!(store.add_suggestion(999).is_err());

        // Changing it leaves the suggestion as the agent wrote it.
        store.save_action_item(Some(item.id), "Fix it now", "", 2).unwrap();
        let times = |progress| store.set_action_item_progress(item.id, progress).map(|item| (item.started_at, item.done_at)).unwrap();
        let (started, done) = times(Progress::InProgress);
        assert!(started.is_some() && done.is_none());
        let (still, done) = times(Progress::Done);
        assert!(still == started && done.is_some());
        assert_eq!(times(Progress::Done), (started, done));
        assert_eq!(times(Progress::InProgress), (started, None));
        assert_eq!(times(Progress::ToDo), (None, None));
        // Done without ever having been in progress.
        assert!(matches!(times(Progress::Done), (None, Some(_))));
        assert_eq!(times(Progress::ToDo), (None, None));
        assert!(store.set_action_item_progress(999, Progress::Done).is_err());
        let ticket = Ticket { name: "ENG-1".into(), url: "https://linear.app/x/issue/ENG-1".into() };
        let item = store.set_ticket(item.id, &ticket).unwrap();
        assert_eq!((item.title.as_str(), item.priority, item.ticket.as_ref()), ("Fix it now", 2, Some(&ticket)));
        let labels = [Label { id: "l1".into(), name: "Bug “x”".into(), color: "#EB5757".into() }];
        assert_eq!(store.set_action_item_labels(item.id, &labels).unwrap().labels, labels);
        assert!(store.set_action_item_labels(999, &labels).is_err());
        // Writing in it leaves them.
        let item = store.save_action_item(Some(item.id), "Fix it now", "", 2).unwrap();
        assert_eq!(item.labels, labels);
        let board = store.board().unwrap();
        assert_eq!((board.runs, board.action_items), (vec![run.clone()], vec![item.clone()]));

        // Deleted, it can be added again.
        store.delete_action_item(item.id).unwrap();
        let again = store.add_suggestion(suggestion.id).unwrap();
        assert_eq!((again.title.as_str(), &again.ticket), ("Fix it", &None));
        let by_hand = store.save_action_item(None, "By hand", "", 0).unwrap();
        assert!(store.save_action_item(None, " ", "", 0).is_err());
        assert!(store.save_action_item(None, "x", "", -1).is_err());
        assert!(store.save_action_item(Some(999), "x", "", 0).is_err());

        // What's to be done outlives the task it came from.
        store.delete_task(task).unwrap();
        assert_eq!(store.board().unwrap().action_items, [ActionItem { suggestion_id: None, ..again }, by_hand]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_message_goes_to_the_next_run_alone() {
        let (dir, store) = fixture("message");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = store.save_task(None, space, None, "Watch", "").unwrap().id;
        let waiting = || store.board().unwrap().tasks[0].message.clone();
        store.set_task_message(task, " Skip phones ").unwrap();
        // Changing something else leaves it.
        store.save_task(Some(task), space, None, "Watch ten", "").unwrap();
        assert_eq!(waiting(), "Skip phones");
        let first = store.start_run(task, "m").unwrap();
        assert_eq!((first.message.as_str(), waiting().as_str()), ("Skip phones", ""));

        // The first was given up on, so its message isn't lost, and one written meanwhile comes after it.
        store.set_task_message(task, "Only May").unwrap();
        let second = store.start_run(task, "m").unwrap();
        assert_eq!(second.message, "Skip phones\n\nOnly May");
        store.complete_run(second.id, "Done", &[], &[], None).unwrap();
        assert_eq!(store.start_run(task, "m").unwrap().message, "");
        // It stays with the run it was for.
        assert!(store.board().unwrap().runs.iter().any(|r| r.id == second.id && r.message == second.message));
        assert!(store.set_task_message(99, "Hi").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
