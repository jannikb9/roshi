//! Copies of the whole board: revisions, which Roshi keeps in its database, and exports, which are
//! files. Both are the same text, so whatever reads one reads the other. Restoring a revision and
//! importing a file replace the board, and save it as a revision first.
//!
//! The board is what you and the agents wrote: problem spaces, groups, tasks and their order, runs
//! with what came out, action items and notes. How many runs may be open, when they expire, and the
//! connected agent are about this Mac and stay as they are. The Linear login is in the keychain.
//!
//! Agents hand in runs by number, also after the board was replaced. A run in progress stays when
//! its task is on the new board too, under its number, and a number is never given out twice.

use crate::board::{artifact_name, now_ms, priority, required, sql, with_store, Artifact, Label, Note, Result, Store, Suggestion, Ticket, LAST_RUN};
use crate::due::Order;
use crate::schedule::Schedule;
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use tauri_plugin_dialog::DialogExt;

const APP: &str = "roshi-board";
/// Goes up when an older Roshi would misread what a newer one writes.
const FORMAT: u32 = 1;
const EXTENSION: &str = "roshi";

/// What a revision's text or an export's file is. The checksum is of the board as it's written there.
#[derive(Serialize, Deserialize)]
struct Envelope<'a> {
    app: String,
    format: u32,
    saved_at: i64,
    checksum: String,
    #[serde(borrow)]
    board: &'a RawValue,
}

/// Read before the rest, which a newer format may have changed.
#[derive(Deserialize)]
struct Head {
    app: String,
    format: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Contents {
    spaces: Vec<SpaceRow>,
    groups: Vec<GroupRow>,
    tasks: Vec<TaskRow>,
    runs: Vec<RunRow>,
    action_items: Vec<ActionItemRow>,
    /// Boards saved before there were any don't have them.
    #[serde(default)]
    notes: Vec<Note>,
    due_order: Order,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpaceRow {
    id: i64,
    name: String,
    question: String,
    color: String,
    created_at: i64,
    /// Boards saved before problem spaces could be moved don't have them.
    #[serde(default)]
    x: Option<i64>,
    #[serde(default)]
    y: Option<i64>,
    /// Nor those from before topics had an order: with the same for all, they're in the one they were created in.
    #[serde(default)]
    position: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GroupRow {
    id: i64,
    space_id: i64,
    name: String,
    icon: String,
    color: String,
    position: i64,
    created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaskRow {
    id: i64,
    space_id: i64,
    group_id: Option<i64>,
    title: String,
    notes: String,
    /// What boards saved by older versions have beside the notes. It's empty in new ones, where those versions still look for it.
    #[serde(default)]
    agent_prompt: String,
    due_position: i64,
    created_at: i64,
    /// Boards saved before there were any don't have them.
    #[serde(default)]
    schedule: Option<Schedule>,
    #[serde(default)]
    scheduled_at: Option<i64>,
    #[serde(default)]
    disabled: bool,
    #[serde(default)]
    no_suggestions: bool,
    #[serde(default)]
    message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunRow {
    id: i64,
    task_id: i64,
    model: String,
    result: String,
    started_at: i64,
    completed_at: Option<i64>,
    reviewed_at: Option<i64>,
    useful: bool,
    /// Boards saved before there was any don't have it.
    #[serde(default)]
    memory: Option<String>,
    #[serde(default)]
    message: String,
    artifacts: Vec<Artifact>,
    suggestions: Vec<Suggestion>,
}

impl RunRow {
    /// Whether it's the same run, and not another one that has its number.
    fn is(&self, other: &RunRow) -> bool {
        (self.id, self.started_at) == (other.id, other.started_at)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActionItemRow {
    id: i64,
    suggestion_id: Option<i64>,
    title: String,
    description: String,
    priority: i64,
    created_at: i64,
    /// Boards saved before tasks could be in progress don't have it.
    #[serde(default)]
    started_at: Option<i64>,
    done_at: Option<i64>,
    ticket: Option<Ticket>,
    /// Boards saved before there were any don't have them.
    #[serde(default)]
    labels: Vec<Label>,
}

/// How much is on a board.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub spaces: usize,
    pub groups: usize,
    pub tasks: usize,
    pub runs: usize,
    pub artifacts: usize,
    pub action_items: usize,
    /// Not counted before there were any.
    #[serde(default)]
    pub notes: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Revision {
    pub id: i64,
    pub name: String,
    pub created_at: i64,
    /// Whether Roshi saved it by itself, before it replaced the board.
    pub automatic: bool,
    pub counts: Counts,
}

/// What replacing the board does to it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Replacement {
    /// The name of the revision or the file.
    pub name: String,
    pub saved_at: i64,
    pub now: Counts,
    pub after: Counts,
    /// The tasks whose runs in progress stay, and those whose runs go because the new board hasn't got them.
    pub kept: Vec<String>,
    pub lost: Vec<String>,
}

/// A file you picked to import, and what's in it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Picked {
    path: PathBuf,
    name: String,
    saved_at: i64,
    counts: Counts,
}

impl Contents {
    fn counts(&self) -> Counts {
        Counts {
            spaces: self.spaces.len(),
            groups: self.groups.len(),
            tasks: self.tasks.len(),
            runs: self.runs.len(),
            artifacts: self.runs.iter().map(|r| r.artifacts.len()).sum(),
            action_items: self.action_items.len(),
            notes: self.notes.len(),
        }
    }

    fn read(conn: &Connection) -> Result<Self> {
        fn all<T>(conn: &Connection, query: &str, from_row: impl FnMut(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
            let mut stmt = sql(conn.prepare(query))?;
            let rows = sql(stmt.query_map([], from_row))?;
            sql(rows.collect())
        }
        let mut artifacts: HashMap<i64, Vec<Artifact>> = HashMap::new();
        for (run, artifact) in all(conn, "SELECT * FROM artifacts ORDER BY id", |r| Ok((r.get("run_id")?, Artifact { name: r.get("name")?, content: r.get("content")? })))? {
            artifacts.entry(run).or_default().push(artifact);
        }
        let mut suggestions: HashMap<i64, Vec<Suggestion>> = HashMap::new();
        for (run, suggestion) in all(conn, "SELECT * FROM suggestions ORDER BY id", |r| Ok((r.get("run_id")?, crate::board::suggestion_from_row(r)?)))? {
            suggestions.entry(run).or_default().push(suggestion);
        }
        let due_order: Option<String> = sql(conn.query_row("SELECT value FROM settings WHERE key = ?1", [crate::due::ORDER], |r| r.get(0)).optional())?;
        Ok(Self {
            spaces: all(conn, "SELECT * FROM spaces ORDER BY id", |r| {
                Ok(SpaceRow { id: r.get("id")?, name: r.get("name")?, question: r.get("question")?, color: r.get("color")?, created_at: r.get("created_at")?, x: r.get("x")?, y: r.get("y")?, position: r.get("position")? })
            })?,
            groups: all(conn, "SELECT * FROM task_groups ORDER BY id", |r| {
                Ok(GroupRow {
                    id: r.get("id")?,
                    space_id: r.get("space_id")?,
                    name: r.get("name")?,
                    icon: r.get("icon")?,
                    color: r.get("color")?,
                    position: r.get("position")?,
                    created_at: r.get("created_at")?,
                })
            })?,
            tasks: all(conn, "SELECT * FROM tasks ORDER BY id", |r| {
                Ok(TaskRow {
                    id: r.get("id")?,
                    space_id: r.get("space_id")?,
                    group_id: r.get("group_id")?,
                    title: r.get("title")?,
                    notes: r.get("notes")?,
                    agent_prompt: String::new(),
                    due_position: r.get("due_position")?,
                    created_at: r.get("created_at")?,
                    schedule: crate::board::schedule_from_row(r)?,
                    scheduled_at: r.get("scheduled_at")?,
                    disabled: r.get("disabled")?,
                    no_suggestions: r.get("no_suggestions")?,
                    message: r.get("message")?,
                })
            })?,
            runs: all(conn, "SELECT * FROM runs ORDER BY id", |r| {
                let id = r.get("id")?;
                Ok(RunRow {
                    id,
                    task_id: r.get("task_id")?,
                    model: r.get("model")?,
                    result: r.get("result")?,
                    started_at: r.get("started_at")?,
                    completed_at: r.get("completed_at")?,
                    reviewed_at: r.get("reviewed_at")?,
                    useful: r.get("useful")?,
                    memory: r.get("memory")?,
                    message: r.get("message")?,
                    artifacts: artifacts.remove(&id).unwrap_or_default(),
                    suggestions: suggestions.remove(&id).unwrap_or_default(),
                })
            })?,
            action_items: all(conn, "SELECT * FROM action_items ORDER BY id", |r| {
                let item = crate::board::action_item_from_row(r)?;
                Ok(ActionItemRow {
                    id: item.id,
                    suggestion_id: item.suggestion_id,
                    title: item.title,
                    description: item.description,
                    priority: item.priority,
                    created_at: item.created_at,
                    started_at: item.started_at,
                    done_at: item.done_at,
                    ticket: item.ticket,
                    labels: item.labels,
                })
            })?,
            notes: all(conn, "SELECT * FROM notes ORDER BY id", crate::board::note_from_row)?,
            due_order: due_order.and_then(|o| serde_json::from_str(&o).ok()).unwrap_or_default(),
        })
    }

    /// Whether everything in it could have been written in Roshi. The database checks what refers to what.
    fn check(&self) -> Result<()> {
        let groups: HashMap<i64, i64> = self.groups.iter().map(|g| (g.id, g.space_id)).collect();
        for task in &self.tasks {
            if task.group_id.is_some_and(|g| groups.get(&g) != Some(&task.space_id)) {
                return Err("a routine is in a group of another topic".into());
            }
            if let Some(schedule) = &task.schedule {
                schedule.checked()?;
            }
        }
        for run in &self.runs {
            for artifact in &run.artifacts {
                artifact_name(&artifact.name)?;
            }
            for suggestion in &run.suggestions {
                priority(suggestion.priority)?;
            }
        }
        self.action_items.iter().try_for_each(|item| priority(item.priority).map(|_| ()))
    }

    /// Settles which runs in progress are on the board once this replaces `now`.
    fn settle_runs(&mut self, now: &Contents) {
        let created: HashMap<i64, i64> = self.tasks.iter().map(|t| (t.id, t.created_at)).collect();
        // Handed in since this was saved: nobody will do that again.
        self.runs.retain(|r| r.completed_at.is_some() || !now.runs.iter().any(|n| n.is(r) && n.completed_at.is_some()));
        // Numbers of deleted tasks are given out again, so the number alone doesn't say it's the same task.
        let staying: Vec<RunRow> = now
            .runs
            .iter()
            .filter(|r| r.completed_at.is_none() && !self.runs.iter().any(|mine| mine.is(r)))
            .filter(|r| now.tasks.iter().any(|t| t.id == r.task_id && created.get(&t.id) == Some(&t.created_at)))
            .cloned()
            .collect();
        // An agent knows its run by its number, so it's the other one that gets a new number.
        let taken: HashSet<i64> = staying.iter().map(|r| r.id).collect();
        let mut last = self.runs.iter().chain(&now.runs).map(|r| r.id).max().unwrap_or(0);
        for run in self.runs.iter_mut().filter(|r| taken.contains(&r.id)) {
            last += 1;
            run.id = last;
        }
        self.runs.extend(staying);
    }

    fn write(&self, tx: &Transaction) -> rusqlite::Result<()> {
        // The rest goes with the problem spaces.
        tx.execute_batch("DELETE FROM action_items; DELETE FROM notes; DELETE FROM spaces;")?;
        for s in &self.spaces {
            tx.execute("INSERT INTO spaces (id, name, question, color, created_at, x, y, position) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)", params![s.id, s.name, s.question, s.color, s.created_at, s.x, s.y, s.position])?;
        }
        for n in &self.notes {
            tx.execute("INSERT INTO notes (id, text, color, x, y, width, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)", params![n.id, n.text, n.color, n.x, n.y, n.width, n.created_at])?;
        }
        for g in &self.groups {
            tx.execute(
                "INSERT INTO task_groups (id, space_id, name, icon, color, position, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![g.id, g.space_id, g.name, g.icon, g.color, g.position, g.created_at],
            )?;
        }
        for t in &self.tasks {
            let schedule = t.schedule.as_ref().map(serde_json::to_string).transpose().map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
            tx.execute(
                "INSERT INTO tasks (id, space_id, group_id, title, notes, due_position, created_at, schedule, scheduled_at, disabled, message, no_suggestions) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![t.id, t.space_id, t.group_id, t.title, t.notes, t.due_position, t.created_at, schedule, t.scheduled_at, t.disabled, t.message, t.no_suggestions],
            )?;
        }
        for r in &self.runs {
            tx.execute(
                "INSERT INTO runs (id, task_id, model, result, started_at, completed_at, reviewed_at, useful, memory, message) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![r.id, r.task_id, r.model, r.result, r.started_at, r.completed_at, r.reviewed_at, r.useful, r.memory, r.message],
            )?;
            for a in &r.artifacts {
                tx.execute("INSERT INTO artifacts (run_id, name, content) VALUES (?1, ?2, ?3)", params![r.id, a.name, a.content])?;
            }
            for s in &r.suggestions {
                tx.execute("INSERT INTO suggestions (id, run_id, title, description, priority) VALUES (?1, ?2, ?3, ?4, ?5)", params![s.id, r.id, s.title, s.description, s.priority])?;
            }
        }
        for a in &self.action_items {
            let (name, url) = a.ticket.as_ref().map(|t| (&t.name, &t.url)).unzip();
            let labels = serde_json::to_string(&a.labels).map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
            tx.execute(
                "INSERT INTO action_items (id, suggestion_id, title, description, priority, created_at, done_at, ticket_name, ticket_url, labels, started_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![a.id, a.suggestion_id, a.title, a.description, a.priority, a.created_at, a.done_at, name, url, labels, a.started_at],
            )?;
        }
        Ok(())
    }
}

fn checksum(text: &str) -> String {
    Sha256::digest(text).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn encode(contents: &Contents, saved_at: i64) -> Result<String> {
    let board = serde_json::value::to_raw_value(contents).map_err(|e| e.to_string())?;
    let envelope = Envelope { app: APP.into(), format: FORMAT, saved_at, checksum: checksum(board.get()), board: &board };
    serde_json::to_string(&envelope).map_err(|e| e.to_string())
}

/// The notes with what older versions kept beside them, as the database was upgraded.
fn with_prompt(task: &mut TaskRow) {
    let prompt = std::mem::take(&mut task.agent_prompt);
    if !prompt.is_empty() {
        task.notes = if task.notes.is_empty() { prompt } else { format!("{}\n\n{prompt}", task.notes) };
    }
}

/// What `encode` wrote and when. `what` is what to call it when it can't be read.
fn decode(bytes: &[u8], what: &str) -> Result<(Contents, i64)> {
    let damaged = || format!("{what} is damaged: part of it is missing or was changed.");
    let foreign = || format!("{what} isn't a board that Roshi exported.");
    // One that breaks off still begins like one of Roshi's.
    let unreadable = || if bytes.starts_with(format!("{{\"app\":\"{APP}\"").as_bytes()) { damaged() } else { foreign() };
    let text = std::str::from_utf8(bytes).map_err(|_| unreadable())?;
    let head: Head = serde_json::from_str(text).map_err(|_| unreadable())?;
    if head.app != APP {
        return Err(foreign());
    }
    if head.format > FORMAT {
        return Err(format!("{what} was exported by a newer Roshi. Update Roshi to import it."));
    }
    let envelope: Envelope = serde_json::from_str(text).map_err(|_| damaged())?;
    if checksum(envelope.board.get()) != envelope.checksum {
        return Err(damaged());
    }
    let mut contents: Contents = serde_json::from_str(envelope.board.get()).map_err(|_| damaged())?;
    contents.tasks.iter_mut().for_each(with_prompt);
    contents.check().map_err(|e| format!("{what} is damaged: {e}."))?;
    Ok((contents, envelope.saved_at))
}

fn insert(conn: &Connection, name: &str, automatic: bool, contents: &Contents) -> Result<Revision> {
    let (created_at, counts) = (now_ms(), contents.counts());
    let summary = serde_json::to_string(&counts).map_err(|e| e.to_string())?;
    sql(conn.execute(
        "INSERT INTO revisions (name, created_at, automatic, counts, contents) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![name, created_at, automatic, summary, encode(contents, created_at)?],
    ))?;
    Ok(Revision { id: conn.last_insert_rowid(), name: name.into(), created_at, automatic, counts })
}

/// What a file is called when it's talked about: its name without the ending.
fn stem(path: &Path) -> String {
    path.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// The board in an exported file, and when it was exported.
fn read_file(path: &Path) -> Result<(Contents, i64)> {
    let what = format!("“{}”", path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default());
    let bytes = std::fs::read(path).map_err(|e| format!("Couldn't read {what}: {e}"))?;
    decode(&bytes, &what)
}

impl Store {
    /// The latest first.
    pub fn revisions(&self) -> Result<Vec<Revision>> {
        let mut stmt = sql(self.conn.prepare("SELECT id, name, created_at, automatic, counts FROM revisions ORDER BY id DESC"))?;
        let rows = sql(stmt.query_map([], |r| {
            let counts: String = r.get(4)?;
            Ok(Revision { id: r.get(0)?, name: r.get(1)?, created_at: r.get(2)?, automatic: r.get(3)?, counts: serde_json::from_str(&counts).unwrap_or_default() })
        }))?;
        sql(rows.collect())
    }

    /// Keeps the board as it is now.
    pub fn save_revision(&self, name: &str) -> Result<Revision> {
        let name = required(name, "The name")?;
        let tx = sql(Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate))?;
        let saved = insert(&tx, &name, false, &Contents::read(&tx)?)?;
        sql(tx.commit())?;
        Ok(saved)
    }

    pub fn delete_revision(&self, id: i64) -> Result<()> {
        sql(self.conn.execute("DELETE FROM revisions WHERE id = ?1", [id])).map(|_| ())
    }

    /// Puts a revision in place of the board. Without `keep` it only says what that would do.
    pub fn restore_revision(&self, id: i64, keep: bool) -> Result<Replacement> {
        let found = self.conn.query_row("SELECT name, contents FROM revisions WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)));
        let (name, text): (String, String) = sql(found.optional())?.ok_or("That revision is gone")?;
        let what = format!("“{name}”");
        let (contents, saved_at) = decode(text.as_bytes(), &what)?;
        self.replace(contents, saved_at, name, "restoring", keep)
    }

    /// The board as a file's text. A run in progress isn't in it: its agent hands it in here and not where the file goes.
    fn export(&self) -> Result<String> {
        let tx = sql(self.conn.unchecked_transaction())?;
        let mut contents = Contents::read(&tx)?;
        contents.runs.retain(|r| r.completed_at.is_some());
        encode(&contents, now_ms())
    }

    /// Writes the board to a file. One that's there already is only replaced once all of it is written.
    pub fn export_to(&self, path: &Path) -> Result<()> {
        let failed = |e: std::io::Error| format!("Couldn't write “{}”: {e}", path.display());
        let mut part = path.as_os_str().to_owned();
        part.push(".part");
        let part = PathBuf::from(part);
        std::fs::write(&part, self.export()?).and_then(|()| std::fs::rename(&part, path)).map_err(|e| {
            let _ = std::fs::remove_file(&part);
            failed(e)
        })
    }

    /// Puts an exported board in place of the board. Without `keep` it only says what that would do.
    pub fn import_from(&self, path: &Path, keep: bool) -> Result<Replacement> {
        let (contents, saved_at) = read_file(path)?;
        self.replace(contents, saved_at, stem(path), "importing", keep)
    }

    /// All of it or nothing. Without `keep` it's done and then undone, so that whatever would stop it shows before you decide.
    fn replace(&self, mut contents: Contents, saved_at: i64, name: String, doing: &str, keep: bool) -> Result<Replacement> {
        // An expired run stays or goes like the others, but its agent has likely given up.
        let live = now_ms() - self.settings()?.run_expiry_minutes * 60 * 1000;
        // Dropped without a commit, it undoes everything.
        let tx = sql(Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate))?;
        let now = Contents::read(&tx)?;
        contents.settle_runs(&now);
        let counts = now.counts();
        if counts != Counts::default() {
            insert(&tx, &format!("Before {doing} “{name}”"), true, &now)?;
        }
        let last = now.runs.iter().chain(&contents.runs).map(|r| r.id).max().unwrap_or(0);
        sql(tx.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))",
            params![LAST_RUN, last.to_string()],
        ))?;
        contents.write(&tx).map_err(|e| match e.sqlite_error_code() {
            Some(rusqlite::ErrorCode::ConstraintViolation) => format!("“{name}” is damaged: something in it refers to what isn't there."),
            _ => format!("Roshi's database: {e}"),
        })?;
        self.set_due_order(contents.due_order)?;
        if keep {
            sql(tx.commit())?;
        }
        let (kept, lost): (Vec<&RunRow>, Vec<&RunRow>) =
            now.runs.iter().filter(|r| r.completed_at.is_none() && r.started_at > live).partition(|r| contents.runs.iter().any(|c| c.is(r)));
        let titles = |runs: Vec<&RunRow>| runs.iter().filter_map(|r| now.tasks.iter().find(|t| t.id == r.task_id)).map(|t| t.title.clone()).collect();
        Ok(Replacement { name, saved_at, now: counts, after: contents.counts(), kept: titles(kept), lost: titles(lost) })
    }
}

// ---------------------------------------------------------------------------------------------
// Tauri commands. The file dialogs open from here, so that the app's page needs no access to files.

#[tauri::command]
pub async fn revisions(workspace: i64) -> Result<Vec<Revision>> {
    with_store(workspace, |s| s.revisions()).await
}

#[tauri::command]
pub async fn save_revision(workspace: i64, name: String) -> Result<Revision> {
    with_store(workspace, move |s| s.save_revision(&name)).await
}

#[tauri::command]
pub async fn delete_revision(workspace: i64, id: i64) -> Result<()> {
    with_store(workspace, move |s| s.delete_revision(id)).await
}

#[tauri::command]
pub async fn preview_restore(workspace: i64, id: i64) -> Result<Replacement> {
    with_store(workspace, move |s| s.restore_revision(id, false)).await
}

#[tauri::command]
pub async fn restore_revision(workspace: i64, id: i64) -> Result<Replacement> {
    with_store(workspace, move |s| s.restore_revision(id, true)).await
}

/// Asks where to, and says what the file is called, or nothing if you cancelled.
#[tauri::command]
pub async fn export_board(workspace: i64, window: tauri::WebviewWindow, name: String) -> Result<Option<String>> {
    with_store(workspace, move |s| {
        let picked = window.dialog().file().set_parent(&window).add_filter("Roshi board", &[EXTENSION]).set_file_name(format!("{name}.{EXTENSION}")).blocking_save_file();
        let Some(picked) = picked else { return Ok(None) };
        let path = picked.into_path().map_err(|e| e.to_string())?;
        s.export_to(&path)?;
        Ok(path.file_name().map(|n| n.to_string_lossy().into_owned()))
    })
    .await
}

/// Asks for a file and says what's in it, or nothing if you cancelled.
#[tauri::command]
pub async fn pick_board(window: tauri::WebviewWindow) -> Result<Option<Picked>> {
    let pick = move || {
        let picked = window.dialog().file().set_parent(&window).add_filter("Roshi board", &[EXTENSION]).blocking_pick_file();
        let Some(picked) = picked else { return Ok(None) };
        let path = picked.into_path().map_err(|e| e.to_string())?;
        let (contents, saved_at) = read_file(&path)?;
        Ok(Some(Picked { name: stem(&path), saved_at, counts: contents.counts(), path }))
    };
    tauri::async_runtime::spawn_blocking(pick).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn preview_import(workspace: i64, path: PathBuf) -> Result<Replacement> {
    with_store(workspace, move |s| s.import_from(&path, false)).await
}

#[tauri::command]
pub async fn import_board(workspace: i64, path: PathBuf) -> Result<Replacement> {
    with_store(workspace, move |s| s.import_from(&path, true)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::{NewSuggestion, Position, Progress};

    fn fixture(name: &str) -> (PathBuf, Store) {
        let dir = std::env::temp_dir().join(format!("roshi-revision-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open_at(&dir.join("roshi.db")).unwrap();
        (dir, store)
    }

    fn contents(store: &Store) -> Contents {
        Contents::read(&store.conn).unwrap()
    }

    /// A board with one of everything, in an order of its own. Gives back its tasks: one that was done, and one that wasn't.
    fn fill(store: &Store) -> (i64, i64) {
        let space = store.save_space(None, "Checkout", "Why do people leave?", "pink").unwrap().id;
        let a = store.save_group(None, space, "Recordings", "video", "blue").unwrap().id;
        let b = store.save_group(None, space, "Analytics", "chart", "green").unwrap().id;
        store.move_group(b, space, Some(a)).unwrap();
        let done = store.save_task(None, space, Some(a), "Watch 20 sessions", "First orders\n\nOpen them").unwrap().id;
        let other = store.save_task(None, space, None, "Count", "Count them").unwrap().id;
        let run = store.start_run(done, "m").unwrap().id;
        let artifacts = [Artifact { name: "b.html".into(), content: "<h1>“Hi”</h1>".into() }, Artifact { name: "a.html".into(), content: "A".into() }];
        let suggestions = [NewSuggestion { title: "Fix it".into(), description: "Soon".into(), priority: 2 }, NewSuggestion { title: "Not this".into(), description: String::new(), priority: 0 }];
        let run = store.complete_run(run, "# Done", &artifacts, &suggestions, Some("Watched: s1")).unwrap();
        store.set_run_reviewed(run.id, true).unwrap();
        store.set_run_useful(run.id, true).unwrap();
        let item = store.add_suggestion(run.suggestions[0].id).unwrap().id;
        store.set_ticket(item, &Ticket { name: "ENG-1".into(), url: "https://linear.app/x".into() }).unwrap();
        store.set_action_item_progress(item, Progress::InProgress).unwrap();
        store.set_action_item_progress(item, Progress::Done).unwrap();
        store.set_action_item_labels(item, &[Label { id: "l1".into(), name: "Bug".into(), color: "#EB5757".into() }]).unwrap();
        store.save_action_item(None, "By hand", "", 1).unwrap();
        store.arrange_due(&[other, done]).unwrap();
        store.set_task_schedule(done, Some(&Schedule { days: vec![7], times: vec!["09:00".into()] })).unwrap();
        store.set_task_disabled(done, true).unwrap();
        store.set_task_no_suggestions(done, true).unwrap();
        store.set_task_message(done, "Skip phones").unwrap();
        store.arrange(&[Position { id: space, x: -40, y: 80 }], &[]).unwrap();
        store.save_note(None, "Ask support", "amber", 5, -6, 340).unwrap();
        (done, other)
    }

    #[test]
    fn an_exported_board_comes_back_as_it_was() {
        let (dir, store) = fixture("round-trip");
        let (_, other) = fill(&store);
        let whole = contents(&store);
        store.set_run_limit(9).unwrap();
        store.connect_agent("every hour").unwrap();
        store.start_run(other, "m").unwrap();
        let file = dir.join("My board.roshi");
        store.export_to(&file).unwrap();
        // Over the one that's there, and leaving nothing else behind.
        store.export_to(&file).unwrap();
        assert!(!dir.join("My board.roshi.part").exists());
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(!text.contains("every hour"));

        let (elsewhere, fresh) = fixture("round-trip-elsewhere");
        let said = fresh.import_from(&file, true).unwrap();
        assert_eq!((said.name.as_str(), said.now, &said.after), ("My board", Counts::default(), &whole.counts()));
        // As before the run in progress, but for the order, in which starting it moved its task.
        let mut came = contents(&fresh);
        for (task, was) in came.tasks.iter_mut().zip(&whole.tasks) {
            task.due_position = was.due_position;
        }
        assert_eq!(came, whole);
        assert_eq!(fresh.settings().unwrap().run_limit, 5);
        assert_eq!(fresh.settings().unwrap().agent, None);
        // An empty board isn't worth keeping.
        assert!(fresh.revisions().unwrap().is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
        std::fs::remove_dir_all(&elsewhere).unwrap();
    }

    #[test]
    fn instructions_of_older_boards_become_part_of_the_description() {
        let (dir, store) = fixture("old-instructions");
        fill(&store);
        let mut before = contents(&store);
        for (task, (notes, prompt)) in before.tasks.iter_mut().zip([("Why", "How"), ("", "How")]) {
            (task.notes, task.agent_prompt) = (notes.into(), prompt.into());
        }
        let (read, _) = decode(encode(&before, 0).unwrap().as_bytes(), "It").unwrap();
        assert_eq!(read.tasks.iter().map(|t| (t.notes.as_str(), t.agent_prompt.as_str())).collect::<Vec<_>>(), [("Why\n\nHow", ""), ("How", "")]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_boards_from_before_there_were_labels_memory_schedules_and_notes() {
        let (dir, store) = fixture("no-labels");
        fill(&store);
        let mut before = contents(&store);
        before.action_items.iter_mut().for_each(|item| (item.labels, item.started_at) = (vec![], None));
        before.runs.iter_mut().for_each(|run| (run.memory, run.message) = (None, String::new()));
        before.tasks.iter_mut().for_each(|task| (task.schedule, task.scheduled_at, task.disabled, task.no_suggestions, task.message) = (None, None, false, false, String::new()));
        before.spaces.iter_mut().for_each(|space| (space.x, space.y, space.position) = (None, None, 0));
        // From before they had a width.
        let mut note = serde_json::to_value(&before.notes[0]).unwrap();
        note.as_object_mut().unwrap().remove("width").unwrap();
        assert_eq!(serde_json::from_value::<Note>(note).unwrap().width, 220);
        before.notes.clear();
        let mut board = serde_json::to_value(&before).unwrap();
        board.as_object_mut().unwrap().remove("notes").unwrap();
        for space in board["spaces"].as_array_mut().unwrap() {
            space.as_object_mut().unwrap().remove("x").unwrap();
            space.as_object_mut().unwrap().remove("y").unwrap();
            space.as_object_mut().unwrap().remove("position").unwrap();
        }
        for item in board["actionItems"].as_array_mut().unwrap() {
            item.as_object_mut().unwrap().remove("labels").unwrap();
        }
        for run in board["runs"].as_array_mut().unwrap() {
            run.as_object_mut().unwrap().remove("memory").unwrap();
            run.as_object_mut().unwrap().remove("message").unwrap();
        }
        for task in board["tasks"].as_array_mut().unwrap() {
            task.as_object_mut().unwrap().remove("schedule").unwrap();
            task.as_object_mut().unwrap().remove("scheduledAt").unwrap();
            task.as_object_mut().unwrap().remove("disabled").unwrap();
            task.as_object_mut().unwrap().remove("noSuggestions").unwrap();
            task.as_object_mut().unwrap().remove("message").unwrap();
        }
        assert_eq!(serde_json::from_value::<Contents>(board).unwrap(), before);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn refuses_what_it_cannot_read_and_leaves_the_board() {
        let (dir, store) = fixture("refuses");
        fill(&store);
        let before = contents(&store);
        let good = store.export().unwrap();
        let file = dir.join("x.roshi");
        let refused = |text: &[u8]| {
            std::fs::write(&file, text).unwrap();
            assert_eq!(store.import_from(&file, false).unwrap_err(), store.import_from(&file, true).unwrap_err());
            assert_eq!(contents(&store), before);
            assert!(store.revisions().unwrap().is_empty());
            store.import_from(&file, true).unwrap_err()
        };
        for text in ["", "Groceries", "{}", "[]", r#"{"app":"other","format":1}"#] {
            assert!(refused(text.as_bytes()).contains("isn't a board that Roshi exported"), "{text}");
        }
        assert!(refused(&[0xff, 0xd8, 0xff]).contains("isn't a board"));
        assert!(refused(good.replacen("\"format\":1", "\"format\":2", 1).as_bytes()).contains("newer Roshi"));
        assert!(refused(br#"{"app":"roshi-board","format":7,"else":true}"#).contains("newer Roshi"));
        assert!(refused(&good.as_bytes()[..good.len() / 2]).contains("damaged"));
        assert!(refused(good.replacen("Watch 20", "Watch 30", 1).as_bytes()).contains("damaged"));

        // Whole, but not a board there could be.
        let mut wrong = before.clone();
        wrong.runs[0].task_id = 999;
        assert!(refused(encode(&wrong, 0).unwrap().as_bytes()).contains("refers to what isn't there"));
        let mut wrong = before.clone();
        wrong.action_items[0].priority = 9;
        assert!(refused(encode(&wrong, 0).unwrap().as_bytes()).contains("damaged"));
        let mut wrong = before.clone();
        wrong.runs[0].artifacts[0].name = "../x.html".into();
        assert!(refused(encode(&wrong, 0).unwrap().as_bytes()).contains("damaged"));
        assert!(store.import_from(&dir.join("gone.roshi"), true).unwrap_err().contains("Couldn't read"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restoring_can_be_undone_and_leaves_the_settings() {
        let (dir, store) = fixture("restores");
        let (done, _) = fill(&store);
        let first = contents(&store);
        let saved = store.save_revision(" First ").unwrap();
        assert_eq!((saved.name.as_str(), saved.automatic, &saved.counts), ("First", false, &first.counts()));

        store.delete_task(done).unwrap();
        store.save_space(None, "New", "", "gray").unwrap();
        store.set_due_order(Order::LeastRun).unwrap();
        store.set_run_limit(9).unwrap();
        store.connect_agent("every hour").unwrap();
        let (second, settings) = (contents(&store), store.settings().unwrap());

        // Looking at what it would do changes nothing.
        let said = store.restore_revision(saved.id, false).unwrap();
        assert_eq!((&said.now, &said.after), (&second.counts(), &first.counts()));
        assert_eq!((contents(&store), store.revisions().unwrap().len()), (second.clone(), 1));

        assert_eq!(store.restore_revision(saved.id, true).unwrap(), said);
        assert_eq!(contents(&store), first);
        assert_eq!(store.settings().unwrap(), settings);
        let before = store.revisions().unwrap().remove(0);
        assert_eq!((before.name.as_str(), before.automatic), ("Before restoring “First”", true));
        store.restore_revision(before.id, true).unwrap();
        assert_eq!(contents(&store), second);

        store.delete_revision(saved.id).unwrap();
        assert!(store.restore_revision(saved.id, true).is_err());
        assert_eq!(contents(&store), second);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn runs_in_progress_can_be_handed_in_after_restoring() {
        let (dir, store) = fixture("in-progress");
        let (_, task) = fill(&store);
        let saved = store.save_revision("Before").unwrap();
        let space = contents(&store).spaces[0].id;
        let new = store.save_task(None, space, None, "New", "Do it").unwrap().id;
        let (stays, goes) = (store.start_run(task, "m").unwrap().id, store.start_run(new, "m").unwrap().id);

        let said = store.restore_revision(saved.id, true).unwrap();
        assert_eq!((said.kept, said.lost), (vec!["Count".to_string()], vec!["New".to_string()]));
        assert!(store.complete_run(goes, "Late", &[], &[], None).is_err());
        // Its number isn't given to another run, which would then get its result.
        assert!(store.start_run(task, "m").unwrap().id > goes);
        assert_eq!(store.complete_run(stays, "In time", &[], &[], None).unwrap().task_id, task);

        // Going back brings the one that went, and leaves out what was handed in since.
        let before = store.revisions().unwrap().remove(0);
        store.restore_revision(before.id, true).unwrap();
        assert!(store.run(stays).is_err());
        assert_eq!(store.complete_run(goes, "After all", &[], &[], None).unwrap().task_id, new);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_run_in_progress_keeps_its_number_from_an_imported_one() {
        let (dir, store) = fixture("numbers");
        let (_, task) = fill(&store);
        let mut file = contents(&store);
        let live = store.start_run(task, "m").unwrap();
        // Another board's run that has the same number.
        file.runs[0].id = live.id;
        let path = dir.join("other.roshi");
        std::fs::write(&path, encode(&file, 0).unwrap()).unwrap();
        store.import_from(&path, true).unwrap();
        let now = contents(&store);
        assert_eq!(now.runs.len(), 2);
        assert!(now.runs.iter().any(|r| r.id > live.id && r.result == "# Done" && r.artifacts.len() == 2));
        assert_eq!(store.complete_run(live.id, "Mine", &[], &[], None).unwrap().task_id, task);

        // A task that only has the same number isn't the same one.
        let live = store.start_run(task, "m").unwrap();
        file.tasks.iter_mut().for_each(|t| t.created_at -= 1);
        std::fs::write(&path, encode(&file, 0).unwrap()).unwrap();
        assert_eq!(store.import_from(&path, true).unwrap().lost, ["Count"]);
        assert!(store.complete_run(live.id, "Mine", &[], &[], None).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
