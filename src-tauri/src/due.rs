//! Which tasks are due, in the order agents get them. Roshi doesn't start agents: one that asks for
//! the next task gets the one on top, and how the list is ordered decides which that is.
//!
//! A run is open while it's in progress and until you've reviewed what came out. A task with an
//! open run isn't due, and only so many runs may be open at once, so that agents don't do more than
//! you can look at. A run in progress for longer than the expiry is given up on: it no longer holds
//! up its task, though the agent can still hand it in.
//!
//! A task with a schedule isn't in that list (see schedule.rs). Once its time has come it goes before
//! the list, however many runs are open, and its own don't count: you said when you want it. Only a
//! run in progress holds it up, not one you haven't reviewed.
//!
//! A disabled task is in neither, until you enable it again.

use crate::board::{now_ms, required, run_from_row, sql, begin_run, task_from_row, with_store, Result, Run, Store, Task};
use crate::schedule::Schedule;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::HashMap;

/// How the due tasks are ordered.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Order {
    /// What paid off and has waited, and every so often what hasn't run in a long time: see `smart`.
    #[default]
    Smart,
    /// As you arranged them. A task that runs goes to the end, as in a queue.
    Manual,
    MostActionItems,
    LeastRun,
    MostRun,
}

/// A due task, with what its order is made of and how well it did so far.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DueTask {
    pub task_id: i64,
    pub runs: i64,
    pub last_run_at: Option<i64>,
    /// The action items that came of its runs' suggestions.
    pub action_items: i64,
    /// The runs that were handed in, and how many of them you marked as useful.
    pub reports: i64,
    pub useful: i64,
    /// On top in Smart order to try what hasn't run in a while, not for what it brought.
    pub explores: bool,
}

/// A task with times of its own, and no run in progress.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scheduled {
    #[serde(flatten)]
    pub task: DueTask,
    /// Whether its time has come, and no run started since.
    pub due: bool,
    /// The time that has come, or else the next one.
    pub at: i64,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Due {
    /// Those with an agent prompt and a schedule. The due ones come first, and all of them by their time.
    pub scheduled: Vec<Scheduled>,
    /// Until when agents get nothing from the queue, if one of its tasks started too recently: see `Settings::queue_gap_minutes`.
    pub paused_until: Option<i64>,
    pub order: Order,
    /// How many of `tasks` are due: as many as more runs may be open. The others wait.
    pub slots: i64,
    /// The runs in progress and those to review, without those of tasks with a schedule.
    pub open: i64,
    /// Those with an agent prompt, no schedule and no open run, the next first.
    pub tasks: Vec<DueTask>,
}

/// What you set about agents and their runs.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// How many runs may be open at once.
    pub run_limit: i64,
    /// After how long a run in progress expires.
    pub run_expiry_minutes: i64,
    /// How long after a task of the queue started the next one may, or 0 for whenever an agent asks. So
    /// an agent can ask often, for the tasks with a schedule, and still do few of the others.
    pub queue_gap_minutes: i64,
    /// The agent that's scheduled to do tasks by itself, unless there's none.
    pub agent: Option<Agent>,
}

/// An agent's schedule, as it said it set it up. The schedule itself is Claude's, and Roshi can't read it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    /// How often it does a task, in words: "every hour".
    pub pace: String,
    pub connected_at: i64,
}

/// What an agent that asks for a task gets.
#[derive(Debug, PartialEq)]
pub enum Next {
    Run(Task, Run),
    /// As many runs are open as may be.
    Full { open: i64, limit: i64 },
    /// One of the queue started too recently.
    Paused { until: i64 },
    /// No task has an agent prompt and no open run.
    Nothing,
}

pub(crate) const ORDER: &str = "due_order";
const RUN_LIMIT: (&str, i64) = ("run_limit", 5);
const AGENT: &str = "agent";
const RUN_EXPIRY: (&str, i64) = ("run_expiry_minutes", 4 * 60);
const QUEUE_GAP: (&str, i64) = ("queue_gap_minutes", 0);
/// Up to a week.
pub const QUEUE_GAPS: std::ops::RangeInclusive<i64> = 0..=7 * 24 * 60;
/// An agent that asks every two hours does so a little sooner or later each time, and still gets a task each time.
const EARLY_MS: i64 = 5 * 60 * 1000;
pub const RUN_LIMITS: std::ops::RangeInclusive<i64> = 1..=100;
/// From ten minutes to a week.
pub const RUN_EXPIRIES: std::ops::RangeInclusive<i64> = 10..=7 * 24 * 60;
/// In Smart order, every fifth task handed out is one that hasn't run in the longest time.
const EXPLORE_EVERY: i64 = 5;
/// How long until an action item counts half as much: what paid off lately says more than what paid off once.
const HALF_LIFE_MS: f64 = 14.0 * 24.0 * 3600.0 * 1000.0;

/// A due task and what's needed to order it.
struct Candidate {
    due: DueTask,
    created_at: i64,
    position: i64,
    /// When it last ran, or else when it was created.
    since: i64,
    /// 1, and for each action item that came of it up to 1 more, the more recent the more.
    value: f64,
}

impl Candidate {
    /// What a run of it is likely worth by now: it pays off more, the more it did lately and the
    /// longer it has waited. A task that paid off runs more often, and none waits forever.
    fn worth(&self, now: i64) -> f64 {
        self.value * (now - self.since).max(0) as f64
    }

    /// Never run before run, then what ran longest ago.
    fn neglect(&self) -> (bool, i64) {
        (self.due.runs > 0, self.since)
    }
}

/// Sorts what's due. In Smart order, `started` says how many runs were started so far, which says
/// whether the next one explores.
fn arrange(mut all: Vec<Candidate>, order: Order, now: i64, started: i64) -> Vec<DueTask> {
    let ran_longest_ago = |a: &Candidate, b: &Candidate| a.neglect().cmp(&b.neglect());
    match order {
        Order::Smart => all.sort_by(|a, b| b.worth(now).total_cmp(&a.worth(now)).then(a.created_at.cmp(&b.created_at))),
        Order::Manual => all.sort_by_key(|c| (c.position, c.due.task_id)),
        Order::MostActionItems => all.sort_by(|a, b| b.due.action_items.cmp(&a.due.action_items).then(ran_longest_ago(a, b))),
        Order::LeastRun => all.sort_by(|a, b| a.due.runs.cmp(&b.due.runs).then(ran_longest_ago(a, b))),
        Order::MostRun => all.sort_by(|a, b| b.due.runs.cmp(&a.due.runs).then(ran_longest_ago(a, b))),
    }
    if order == Order::Smart && started % EXPLORE_EVERY == EXPLORE_EVERY - 1 {
        if let Some(i) = (0..all.len()).min_by(|&a, &b| ran_longest_ago(&all[a], &all[b]).then(all[a].created_at.cmp(&all[b].created_at))) {
            let mut first = all.remove(i);
            first.due.explores = true;
            all.insert(0, first);
        }
    }
    all.into_iter().map(|c| c.due).collect()
}

impl Store {
    /// A setting, unless it was never set. One this version can't read is from a newer one, and doesn't count either.
    pub(crate) fn setting<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let saved: Option<String> = sql(self.conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional())?;
        Ok(saved.and_then(|s| serde_json::from_str(&s).ok()))
    }

    pub(crate) fn set_setting<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        let value = serde_json::to_string(value).map_err(|e| e.to_string())?;
        sql(self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![key, value],
        ))?;
        Ok(())
    }

    pub fn due_order(&self) -> Result<Order> {
        Ok(self.setting(ORDER)?.unwrap_or_default())
    }

    pub fn set_due_order(&self, order: Order) -> Result<()> {
        self.set_setting(ORDER, &order)
    }

    pub fn settings(&self) -> Result<Settings> {
        Ok(Settings {
            run_limit: self.setting(RUN_LIMIT.0)?.unwrap_or(RUN_LIMIT.1),
            run_expiry_minutes: self.setting(RUN_EXPIRY.0)?.unwrap_or(RUN_EXPIRY.1),
            queue_gap_minutes: self.setting(QUEUE_GAP.0)?.unwrap_or(QUEUE_GAP.1),
            agent: self.setting(AGENT)?,
        })
    }

    pub fn set_run_limit(&self, limit: i64) -> Result<()> {
        if !RUN_LIMITS.contains(&limit) {
            return Err(format!("At most {} and at least {} runs can be open at once", RUN_LIMITS.end(), RUN_LIMITS.start()));
        }
        self.set_setting(RUN_LIMIT.0, &limit)
    }

    pub fn set_run_expiry(&self, minutes: i64) -> Result<()> {
        if !RUN_EXPIRIES.contains(&minutes) {
            return Err("A run can expire after ten minutes at the soonest, and a week at the latest".into());
        }
        self.set_setting(RUN_EXPIRY.0, &minutes)
    }

    pub fn set_queue_gap(&self, minutes: i64) -> Result<()> {
        if !QUEUE_GAPS.contains(&minutes) {
            return Err("The queue can wait for a week at most".into());
        }
        self.set_setting(QUEUE_GAP.0, &minutes)
    }

    /// Keeps that an agent is scheduled, and how often. One that says so again changed its pace.
    pub fn connect_agent(&self, pace: &str) -> Result<Agent> {
        let agent = Agent { pace: required(pace, "The pace")?, connected_at: now_ms() };
        self.set_setting(AGENT, &agent)?;
        Ok(agent)
    }

    pub fn forget_agent(&self) -> Result<()> {
        sql(self.conn.execute("DELETE FROM settings WHERE key = ?1", [AGENT]))?;
        Ok(())
    }

    /// The due tasks, the next one first.
    pub fn due(&self) -> Result<Due> {
        self.due_at(now_ms())
    }

    pub fn due_at(&self, now: i64) -> Result<Due> {
        let settings = self.settings()?;
        // Started after this, a run in progress hasn't expired.
        let live = now - settings.run_expiry_minutes * 60 * 1000;
        let mut paid: HashMap<i64, f64> = HashMap::new();
        let mut items: HashMap<i64, i64> = HashMap::new();
        let mut stmt = sql(self.conn.prepare(
            "SELECT r.task_id, a.created_at FROM action_items a JOIN suggestions s ON s.id = a.suggestion_id JOIN runs r ON r.id = s.run_id",
        ))?;
        for row in sql(stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))))? {
            let (task, at) = sql(row)?;
            *paid.entry(task).or_default() += 0.5_f64.powf((now - at).max(0) as f64 / HALF_LIFE_MS);
            *items.entry(task).or_default() += 1;
        }
        let mut stmt = sql(self.conn.prepare(
            "SELECT t.id, t.created_at, t.due_position,
                (SELECT COUNT(*) FROM runs r WHERE r.task_id = t.id),
                (SELECT MAX(r.started_at) FROM runs r WHERE r.task_id = t.id),
                (SELECT COUNT(*) FROM runs r WHERE r.task_id = t.id AND r.completed_at IS NOT NULL),
                (SELECT COUNT(*) FROM runs r WHERE r.task_id = t.id AND r.useful),
                t.schedule, t.scheduled_at,
                (SELECT MAX(r.started_at) FROM runs r WHERE r.task_id = t.id AND r.completed_at IS NOT NULL)
            FROM tasks t
            WHERE t.agent_prompt <> '' AND NOT t.disabled AND NOT EXISTS (
                SELECT 1 FROM runs r WHERE r.task_id = t.id AND (
                    r.completed_at IS NULL AND r.started_at > ?1 OR t.schedule IS NULL AND r.completed_at IS NOT NULL AND r.reviewed_at IS NULL
                )
            )",
        ))?;
        let rows = sql(stmt.query_map([live], |r| {
            let (task_id, created_at, position, runs, last_run_at): (i64, i64, i64, i64, Option<i64>) =
                (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?);
            let candidate = Candidate {
                due: DueTask { task_id, runs, last_run_at, action_items: 0, reports: r.get(5)?, useful: r.get(6)?, explores: false },
                created_at,
                position,
                since: last_run_at.unwrap_or(created_at),
                value: 1.0,
            };
            // What came of the time that's past: a run that expired doesn't count, so that its task is due again.
            let settled = r.get::<_, Option<i64>>(8)?.max(r.get(9)?).unwrap_or(0);
            Ok((candidate, crate::board::schedule_from_row(r)?, settled))
        }))?;
        let (mut all, mut scheduled): (Vec<Candidate>, Vec<Scheduled>) = (vec![], vec![]);
        for row in rows {
            let (mut c, schedule, settled): (Candidate, Option<Schedule>, i64) = sql(row)?;
            c.value += paid.get(&c.due.task_id).copied().unwrap_or(0.0);
            c.due.action_items = items.get(&c.due.task_id).copied().unwrap_or(0);
            let Some(schedule) = schedule else {
                all.push(c);
                continue;
            };
            let past = schedule.last(now).filter(|at| *at > settled);
            if let Some(at) = past.or_else(|| schedule.next(now)) {
                scheduled.push(Scheduled { task: c.due, due: past.is_some(), at });
            }
        }
        scheduled.sort_by_key(|s| (!s.due, s.at, s.task.task_id));
        // Of the queue's tasks alone: the others come and go by themselves.
        let (started, last_started, open): (i64, Option<i64>, i64) = sql(self.conn.query_row(
            "SELECT COUNT(*), MAX(r.started_at),
                COUNT(CASE WHEN r.completed_at IS NULL AND r.started_at > ?1 OR r.completed_at IS NOT NULL AND r.reviewed_at IS NULL THEN 1 END)
            FROM runs r JOIN tasks t ON t.id = r.task_id WHERE t.schedule IS NULL",
            [live],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ))?;
        let gap = settings.queue_gap_minutes * 60 * 1000;
        let paused_until = last_started.map(|at| at + gap - EARLY_MS).filter(|until| gap > 0 && *until > now);
        let order = self.due_order()?;
        let tasks = arrange(all, order, now, started);
        let slots = (settings.run_limit - open).clamp(0, tasks.len() as i64);
        Ok(Due { scheduled, paused_until, order, slots, open, tasks })
    }

    /// Puts the due tasks in your own order, which from then on is the one they're in.
    pub fn arrange_due(&self, ids: &[i64]) -> Result<()> {
        let tx = sql(self.conn.unchecked_transaction())?;
        for (position, id) in ids.iter().enumerate() {
            sql(tx.execute("UPDATE tasks SET due_position = ?2 WHERE id = ?1", params![id, position as i64]))?;
        }
        sql(tx.commit())?;
        self.set_due_order(Order::Manual)
    }

    /// Starts a run of the scheduled task that has been due the longest, or else of the one on top of the
    /// queue, for an agent that asks what to do. Two that ask at once get different tasks.
    pub fn next_task(&self, model: &str) -> Result<Next> {
        let model = required(model, "The model")?;
        let tx = sql(Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate))?;
        let due = self.due()?;
        let id = match (due.scheduled.first().filter(|s| s.due), due.tasks.first()) {
            (Some(scheduled), _) => scheduled.task.task_id,
            (None, None) => return Ok(Next::Nothing),
            (None, Some(_)) if due.slots == 0 => return Ok(Next::Full { open: due.open, limit: self.settings()?.run_limit }),
            (None, Some(next)) => match due.paused_until {
                Some(until) => return Ok(Next::Paused { until }),
                None => next.task_id,
            },
        };
        let run = begin_run(&tx, id, &model)?;
        let task = sql(tx.query_row("SELECT * FROM tasks WHERE id = ?1", [id], task_from_row))?;
        sql(tx.commit())?;
        Ok(Next::Run(task, run))
    }

    /// Starts a run of a task you picked, whatever is on top and however many runs are open: the limit
    /// is for agents that take tasks by themselves. Not while it has an open run, as it isn't due then,
    /// but one with a schedule can start before its time.
    pub fn start_task(&self, id: i64, model: &str) -> Result<(Task, Run)> {
        let tx = sql(Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate))?;
        let task = sql(tx.query_row("SELECT * FROM tasks WHERE id = ?1", [id], task_from_row).optional())?.ok_or_else(|| format!("There's no routine {id}"))?;
        if task.agent_prompt.is_empty() {
            return Err(format!("“{}” has no agent prompt, which says how to do it", task.title));
        }
        if task.disabled {
            return Err(format!("“{}” is disabled. Enable it in Roshi to run it", task.title));
        }
        let due = self.due()?;
        if !due.tasks.iter().chain(due.scheduled.iter().map(|s| &s.task)).any(|t| t.task_id == id) {
            if task.schedule.is_some() {
                return Err(format!("“{}” is in progress already", task.title));
            }
            return Err(format!("“{}” has an open run already: it's in progress, or its result waits to be reviewed in Roshi", task.title));
        }
        let run = begin_run(&tx, id, model)?;
        sql(tx.commit())?;
        Ok((task, run))
    }

    /// A run, as an agent that hands it in names it.
    pub fn run(&self, id: i64) -> Result<Run> {
        sql(self.conn.query_row("SELECT * FROM runs WHERE id = ?1", [id], run_from_row).optional())?.ok_or_else(|| format!("There's no run {id}"))
    }
}

// ---------------------------------------------------------------------------------------------
// Tauri commands

#[tauri::command]
pub async fn due_tasks(workspace: i64) -> Result<Due> {
    with_store(workspace, |s| s.due()).await
}

#[tauri::command]
pub async fn set_due_order(workspace: i64, order: Order) -> Result<Due> {
    with_store(workspace, move |s| {
        s.set_due_order(order)?;
        s.due()
    })
    .await
}

#[tauri::command]
pub async fn arrange_due(workspace: i64, ids: Vec<i64>) -> Result<Due> {
    with_store(workspace, move |s| {
        s.arrange_due(&ids)?;
        s.due()
    })
    .await
}

#[tauri::command]
pub async fn set_run_limit(workspace: i64, limit: i64) -> Result<Due> {
    with_store(workspace, move |s| {
        s.set_run_limit(limit)?;
        s.due()
    })
    .await
}

#[tauri::command]
pub async fn set_run_expiry(workspace: i64, minutes: i64) -> Result<Due> {
    with_store(workspace, move |s| {
        s.set_run_expiry(minutes)?;
        s.due()
    })
    .await
}

#[tauri::command]
pub async fn set_queue_gap(workspace: i64, minutes: i64) -> Result<Due> {
    with_store(workspace, move |s| {
        s.set_queue_gap(minutes)?;
        s.due()
    })
    .await
}

#[tauri::command]
pub async fn forget_agent(workspace: i64) -> Result<()> {
    with_store(workspace, |s| s.forget_agent()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::NewSuggestion;

    const DAY: i64 = 24 * 3600 * 1000;

    fn fixture(name: &str) -> (std::path::PathBuf, Store) {
        let dir = std::env::temp_dir().join(format!("roshi-due-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open_at(&dir.join("roshi.db")).unwrap();
        (dir, store)
    }

    fn ids(due: &Due) -> Vec<i64> {
        due.tasks.iter().map(|t| t.task_id).collect()
    }

    fn started(next: Next) -> (Task, Run) {
        match next {
            Next::Run(task, run) => (task, run),
            other => panic!("No run started: {other:?}"),
        }
    }

    /// A run of `task` that started `days` ago and was done and reviewed at once, maybe with an action item of it.
    fn ran(store: &Store, task: i64, days: i64, paid: bool) {
        let run = store.start_run(task, "m").unwrap().id;
        let suggestions = if paid { vec![NewSuggestion { title: "Fix".into(), description: String::new(), priority: 0 }] } else { vec![] };
        let run = store.complete_run(run, "Done", &[], &suggestions, None).unwrap();
        store.set_run_reviewed(run.id, true).unwrap();
        let at = now_ms() - days * DAY;
        store.conn.execute("UPDATE runs SET started_at = ?2, completed_at = ?2 WHERE id = ?1", params![run.id, at]).unwrap();
        if paid {
            let item = store.add_suggestion(run.suggestions[0].id).unwrap();
            store.conn.execute("UPDATE action_items SET created_at = ?2 WHERE id = ?1", params![item.id, at]).unwrap();
        }
    }

    #[test]
    fn only_tasks_with_a_prompt_and_no_run_in_progress_are_due() {
        let (dir, store) = fixture("which");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = |title: &str, prompt: &str| store.save_task(None, space, None, title, "", prompt).unwrap().id;
        let (a, _, c) = (task("A", "Do it"), task("B", ""), task("C", "Do it"));
        assert_eq!(ids(&store.due().unwrap()), [a, c]);

        let (next, run) = started(store.next_task("claude-opus-5-5").unwrap());
        assert_eq!((next.id, run.task_id, run.model.as_str()), (a, a, "claude-opus-5-5"));
        assert_eq!(ids(&store.due().unwrap()), [c]);
        assert_eq!(started(store.next_task("m").unwrap()).0.id, c);
        assert_eq!(store.next_task("m").unwrap(), Next::Nothing);
        assert!(store.next_task(" ").is_err());

        // Done, it waits for you to review it, and then it's due again.
        store.complete_run(run.id, "Done", &[], &[], None).unwrap();
        assert!(ids(&store.due().unwrap()).is_empty());
        assert!(store.set_run_reviewed(run.id, true).unwrap().reviewed_at.is_some());
        assert_eq!(ids(&store.due().unwrap()), [a]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn smart_order_runs_what_paid_off_and_explores_every_fifth_time() {
        let (dir, store) = fixture("smart");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = |title: &str| store.save_task(None, space, None, title, "", "Do it").unwrap().id;
        let (paid, dull, fresh) = (task("Paid"), task("Dull"), task("Fresh"));
        // Both waited four days, but one led to action items, and twice.
        ran(&store, paid, 9, true);
        ran(&store, paid, 4, true);
        ran(&store, dull, 4, false);
        let due = store.due().unwrap();
        assert_eq!((due.order, ids(&due)), (Order::Smart, vec![paid, dull, fresh]));
        assert_eq!((due.tasks[0].runs, due.tasks[0].action_items, due.tasks[2].last_run_at), (2, 2, None));

        // The fifth run tries what never ran.
        ran(&store, dull, 3, false);
        let due = store.due().unwrap();
        assert_eq!((ids(&due), due.tasks[0].explores, due.tasks[1].explores), (vec![fresh, paid, dull], true, false));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn other_orders_and_your_own() {
        let (dir, store) = fixture("orders");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = |title: &str| store.save_task(None, space, None, title, "", "Do it").unwrap().id;
        let (a, b, c) = (task("A"), task("B"), task("C"));
        ran(&store, a, 3, false);
        ran(&store, a, 2, false);
        ran(&store, b, 1, true);
        let order = |order| {
            store.set_due_order(order).unwrap();
            ids(&store.due().unwrap())
        };
        assert_eq!(order(Order::MostActionItems), [b, c, a]);
        assert_eq!(order(Order::LeastRun), [c, b, a]);
        assert_eq!(order(Order::MostRun), [a, b, c]);
        // Your own order is the one they ran in so far, as in a queue.
        assert_eq!(order(Order::Manual), [c, a, b]);

        store.arrange_due(&[b, c, a]).unwrap();
        let due = store.due().unwrap();
        assert_eq!((due.order, ids(&due)), (Order::Manual, vec![b, c, a]));
        assert_eq!(started(store.next_task("m").unwrap()).0.id, b);
        assert_eq!(ids(&store.due().unwrap()), [c, a]);
        let run = store.run(store.board().unwrap().runs[0].id).unwrap();
        store.complete_run(run.id, "Done", &[], &[], None).unwrap();
        store.set_run_reviewed(run.id, true).unwrap();
        assert_eq!(ids(&store.due().unwrap()), [c, a, b]);

        // One that gets its prompt only now comes last.
        let late = store.save_task(None, space, None, "Late", "", "").unwrap();
        store.save_task(Some(late.id), space, None, "Late", "", "Do it").unwrap();
        assert_eq!(ids(&store.due().unwrap()), [c, a, b, late.id]);
        assert!(store.run(999).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_task_you_pick_starts_over_the_limit_but_not_twice() {
        let (dir, store) = fixture("picked");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = |title: &str, prompt: &str| store.save_task(None, space, None, title, "", prompt).unwrap().id;
        let (a, b, bare) = (task("A", "Do it"), task("B", "Do it"), task("C", ""));
        store.set_run_limit(1).unwrap();
        store.start_run(a, "m").unwrap();
        let (picked, run) = store.start_task(b, "m").unwrap();
        assert_eq!((picked.id, run.task_id, store.due().unwrap().open), (b, b, 2));
        assert!(store.start_task(b, "m").unwrap_err().contains("open run"));
        store.complete_run(run.id, "Done", &[], &[], None).unwrap();
        assert!(store.start_task(b, "m").unwrap_err().contains("open run"));
        store.set_run_reviewed(run.id, true).unwrap();
        assert!(store.start_task(b, " ").is_err());
        assert!(store.start_task(b, "m").is_ok());
        assert!(store.start_task(bare, "m").unwrap_err().contains("no agent prompt"));
        assert!(store.start_task(999, "m").is_err());
        assert_eq!(store.board().unwrap().runs.len(), 3);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_due_task_says_how_many_reports_were_useful() {
        let (dir, store) = fixture("useful");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = store.save_task(None, space, None, "A", "", "Do it").unwrap().id;
        let record = || {
            let due = store.due().unwrap();
            (due.tasks[0].runs, due.tasks[0].reports, due.tasks[0].useful)
        };
        assert_eq!(record(), (0, 0, 0));
        ran(&store, task, 3, false);
        ran(&store, task, 2, false);
        let run = store.board().unwrap().runs[0].id;
        store.set_run_useful(run, true).unwrap();
        assert!(store.board().unwrap().runs[0].useful);
        assert_eq!(record(), (2, 2, 1));

        // One that expired brought no report, and there's nothing to judge.
        let expired = store.start_run(task, "m").unwrap().id;
        store.conn.execute("UPDATE runs SET started_at = 0 WHERE id = ?1", [expired]).unwrap();
        assert!(store.set_run_useful(expired, true).is_err());
        assert!(store.set_run_useful(999, true).is_err());
        assert_eq!(record(), (3, 2, 1));

        store.set_run_useful(run, false).unwrap();
        assert_eq!(record(), (3, 2, 0));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_agent_says_how_often_it_runs() {
        let (dir, store) = fixture("agent");
        assert_eq!(store.settings().unwrap().agent, None);
        assert!(store.connect_agent(" ").is_err());
        store.connect_agent("every hour").unwrap();
        store.connect_agent("once a day").unwrap();
        assert_eq!(store.settings().unwrap().agent.unwrap().pace, "once a day");
        store.forget_agent().unwrap();
        assert_eq!(store.settings().unwrap().agent, None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_so_many_runs_are_open_and_runs_expire() {
        let (dir, store) = fixture("limit");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let tasks: Vec<i64> = (0..4).map(|i| store.save_task(None, space, None, &format!("T{i}"), "", "Do it").unwrap().id).collect();
        assert_eq!(store.settings().unwrap(), Settings { run_limit: 5, run_expiry_minutes: 240, queue_gap_minutes: 0, agent: None });
        store.set_run_limit(2).unwrap();
        let due = store.due().unwrap();
        assert_eq!((due.slots, due.open, due.tasks.len()), (2, 0, 4));

        // A run in progress and one to review fill both.
        let first = started(store.next_task("m").unwrap()).1;
        store.complete_run(first.id, "Done", &[], &[], None).unwrap();
        let second = started(store.next_task("m").unwrap()).1;
        let due = store.due().unwrap();
        assert_eq!((due.slots, due.open, due.tasks.len()), (0, 2, 2));
        assert_eq!(store.next_task("m").unwrap(), Next::Full { open: 2, limit: 2 });

        // Reviewed, a run is closed.
        store.set_run_reviewed(first.id, true).unwrap();
        assert_eq!(store.due().unwrap().slots, 1);
        store.set_run_reviewed(first.id, false).unwrap();
        assert!(store.set_run_reviewed(second.id, true).is_err());

        // Expired, a run doesn't hold up its task, but it can still be handed in.
        store.set_run_expiry(60).unwrap();
        store.conn.execute("UPDATE runs SET started_at = ?2 WHERE id = ?1", params![second.id, now_ms() - 61 * 60 * 1000]).unwrap();
        let due = store.due().unwrap();
        assert_eq!((due.slots, due.open, due.tasks.len()), (1, 1, 3));
        assert!(due.tasks.iter().any(|t| t.task_id == second.task_id));
        assert!(store.complete_run(second.id, "Late", &[], &[], None).is_ok());
        assert_eq!(store.due().unwrap().slots, 0);

        assert!(store.set_run_limit(0).is_err());
        assert!(store.set_run_expiry(5).is_err());
        assert_eq!(store.board().unwrap().settings, Settings { run_limit: 2, run_expiry_minutes: 60, queue_gap_minutes: 0, agent: None });
        assert_eq!(tasks.len(), 4);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Every day, at the minute it was `minutes` ago.
    fn daily(minutes: i64) -> Schedule {
        use chrono::{Local, TimeZone};
        let at = Local.timestamp_millis_opt(now_ms() - minutes * 60 * 1000).unwrap();
        Schedule { days: (1..=7).collect(), times: vec![at.format("%H:%M").to_string()] }
    }

    #[test]
    fn a_scheduled_task_is_due_at_its_time_and_before_the_queue() {
        let (dir, store) = fixture("scheduled");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = |title: &str| store.save_task(None, space, None, title, "", "Do it").unwrap().id;
        let (queued, plan) = (task("Queued"), task("Food plan"));
        store.set_run_limit(1).unwrap();
        started(store.next_task("m").unwrap());

        // The time that passed before it had the schedule doesn't count.
        store.set_task_schedule(plan, Some(&daily(30))).unwrap();
        let due = store.due().unwrap();
        assert_eq!((ids(&due), due.scheduled.len(), due.scheduled[0].due, due.open), (vec![], 1, false, 1));
        assert!(due.scheduled[0].at > now_ms());
        assert_eq!(store.next_task("m").unwrap(), Next::Nothing);

        // As if it had been set two weeks ago: many times were missed, and it's due once, though the queue is full.
        store.conn.execute("UPDATE tasks SET scheduled_at = ?2 WHERE id = ?1", params![plan, now_ms() - 14 * DAY]).unwrap();
        // Saved again as it is, it stays due.
        store.set_task_schedule(plan, Some(&daily(30))).unwrap();
        assert!(store.due().unwrap().scheduled[0].due);
        let (next, run) = started(store.next_task("m").unwrap());
        assert_eq!((next.id, store.due().unwrap().open), (plan, 1));
        assert!(store.due().unwrap().scheduled.is_empty());
        assert!(store.start_task(plan, "m").unwrap_err().contains("in progress"));

        // Done, it waits for its next time, and not for you to review it.
        store.complete_run(run.id, "Soup", &[], &[], None).unwrap();
        let due = store.due().unwrap();
        assert_eq!((due.scheduled[0].due, due.open), (false, 1));
        store.conn.execute("UPDATE runs SET started_at = ?2 WHERE id = ?1", params![run.id, now_ms() - DAY]).unwrap();
        assert!(store.due().unwrap().scheduled[0].due);
        // It can also start before its time, and one that expires doesn't use up the time.
        let early = store.start_task(plan, "m").unwrap().1;
        store.conn.execute("UPDATE runs SET started_at = ?2 WHERE id = ?1", params![early.id, now_ms() - 5 * 3600 * 1000]).unwrap();
        assert!(store.due().unwrap().scheduled[0].due);

        // Back in the queue, it waits its turn, and its report to review counts again.
        let back = store.set_task_schedule(plan, None).unwrap();
        assert_eq!(back.schedule, None);
        let due = store.due().unwrap();
        assert_eq!((due.scheduled.len(), due.open), (0, 2));
        assert!(!ids(&due).contains(&queued));
        assert!(store.set_task_schedule(999, None).is_err());
        assert!(store.set_task_schedule(plan, Some(&Schedule { days: vec![], times: vec![] })).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_queue_can_go_slower_than_agents_ask() {
        let (dir, store) = fixture("gap");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = |title: &str| store.save_task(None, space, None, title, "", "Do it").unwrap().id;
        let (_, _, watch) = (task("A"), task("B"), task("Watch"));
        store.set_task_schedule(watch, Some(&daily(1))).unwrap();
        store.set_queue_gap(120).unwrap();
        let first = started(store.next_task("m").unwrap()).1;
        assert!(matches!(store.next_task("m").unwrap(), Next::Paused { until } if until > now_ms()));
        // What has a schedule doesn't wait for that.
        store.conn.execute("UPDATE tasks SET scheduled_at = 0 WHERE id = ?1", [watch]).unwrap();
        assert_eq!(started(store.next_task("m").unwrap()).0.id, watch);
        // Nor does the queue wait for it, and asked a minute early, it's close enough.
        store.conn.execute("UPDATE runs SET started_at = ?2 WHERE id = ?1", params![first.id, now_ms() - 119 * 60 * 1000]).unwrap();
        assert_eq!(store.due().unwrap().paused_until, None);
        started(store.next_task("m").unwrap());
        assert!(store.set_queue_gap(-1).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn agents_do_not_get_a_disabled_task() {
        let (dir, store) = fixture("disabled");
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = |title: &str| store.save_task(None, space, None, title, "", "Do it").unwrap().id;
        let (queued, watch) = (task("Queued"), task("Watch"));
        store.set_task_schedule(watch, Some(&daily(30))).unwrap();
        store.conn.execute("UPDATE tasks SET scheduled_at = 0 WHERE id = ?1", [watch]).unwrap();
        let run = store.start_run(queued, "m").unwrap();
        for id in [queued, watch] {
            assert!(store.set_task_disabled(id, true).unwrap().disabled);
        }
        // What was in progress can be handed in, and changing it otherwise doesn't enable it.
        store.complete_run(run.id, "Done", &[], &[], None).unwrap();
        store.set_run_reviewed(run.id, true).unwrap();
        assert!(store.save_task(Some(queued), space, None, "Renamed", "", "Do it").unwrap().disabled);
        let due = store.due().unwrap();
        assert!(due.tasks.is_empty() && due.scheduled.is_empty());
        assert_eq!(store.next_task("m").unwrap(), Next::Nothing);
        assert!(store.start_task(queued, "m").unwrap_err().contains("disabled"));

        // Enabled again, one with a schedule waits for its next time.
        for id in [queued, watch] {
            store.set_task_disabled(id, false).unwrap();
        }
        let due = store.due().unwrap();
        assert_eq!((ids(&due), due.scheduled[0].due, due.scheduled[0].task.task_id), (vec![queued], false, watch));
        assert!(store.set_task_disabled(999, true).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
