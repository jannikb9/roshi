//! `roshi routine next`, `roshi routine start`, `roshi routine done` and `roshi routine update`: how agents get routines, hand in
//! what came out and change it later, and `roshi agent connected`: how one says that it does so on a schedule. `roshi tasks add`,
//! `roshi tasks start` and `roshi tasks done` add one of the user's tasks and say how far one is. It's the
//! app's own program, run with words after it, and it works on the same data whether the app is open
//! or not.

use crate::board::{now_ms, required, sql, Artifact, NewSuggestion, Progress, Result, Run, Store, Task};
use crate::due::Next;
use crate::workspace::{parse_run, run_name, FIRST};
use rusqlite::OptionalExtension;
use serde_json::{json, Value};
use std::io::Read;
use std::path::Path;

const USAGE: &str = "Roshi keeps a queue of routines. An agent asks for the one on top, does it, and hands in what came out.

  roshi routine next --model <model> [--workspace <number>] [--json]
      Starts a run of the next routine and prints what to do, with the run's number and what the
      routine's topic is about. If the user left a message for this run, or earlier
      runs a memory, it prints that too.
      A routine whose scheduled time has come goes first, then the one on top of the queue.
      Prints that nothing is due when no scheduled time has come and the queue has nothing to give: as many
      runs are open as you allow, every routine in it has an open run, or the last one started too
      recently. A run is open until you've reviewed what came out.
      Each workspace has routines of its own. Without --workspace, it's the first one's.

  roshi routine start <routine> --model <model> [--workspace <number>] [--json]
      As roshi routine next, but for the routine with that number, wherever it is in the queue and however
      many runs are open.

  roshi routine done <run> --nothing-new [--result <file>] [--memory <file>]
      Completes a run that found nothing worth the user's time. It's in the run history, but it doesn't
      wait to be reviewed.

  roshi routine done <run> --result <file> [--artifact <file.html>]… [--suggestions <file.json>] [--memory <file>]
      Completes the run, named as it was when it started, as in 12 or 2-12. The result is Markdown, from a file or with - from standard input.
      Each artifact is an HTML page that came out of it, by its file name.
      Suggested tasks are a JSON list of {\"title\", \"description\", \"priority\"}: the
      description is Markdown, the priority urgent, high, medium, low or none. The user can turn
      them off for a routine, and what to do then says so.
      The memory is Markdown for the routine's next run, which starts without knowing anything of this
      one. You decide what it needs, such as which recordings were already watched, or how far you
      got. It replaces the memory there was, so keep what still matters of that. Without --memory,
      it stays as it is.

  roshi routine update <run> [--result <file>] [--artifact <file.html>]… [--suggestions <file.json>] [--memory <file>]
      Changes the report of a run that's done, as when the user asked something about it and the answer
      belongs in it. What you don't give stays as it is, and so does whether the user reviewed it.
      The result replaces the whole result, so hand in all of it. An artifact replaces the one with the same file name,
      or is added. Suggested tasks replace those there were, but the ones the user already added stay. The
      memory can be changed until a later run replaces it.

  roshi tasks add <title> [--description <text>] [--priority <priority>] [--workspace <number>]
      Adds a task to the user's own, and prints its number. Put the title in quotes. The description is
      Markdown, as text or with - from standard input. The priority is urgent, high, medium, low or none.

  roshi tasks start <task> [--workspace <number>]
      Marks one of the user's own tasks as in progress, by its number. Do it before you work on one.

  roshi tasks done <task> [--workspace <number>]
      Marks one of the user's own tasks as done, by its number. Ask the user first whether it is.

  roshi agent connected --pace <how often> [--workspace <number>]
      Tells Roshi that you're scheduled to do a workspace's routines, and how often, as in \"every hour\". Say it
      again when that changes.";

/// What the app does with these words: `None` when they're not a command, and it should open.
pub fn run(args: &[String]) -> Option<i32> {
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    // `roshi task` is an easy slip for `roshi tasks`, so it's the same.
    let done = match words.as_slice() {
        // Asking for help after a command, as with most tools, shows it instead of running the command.
        ["help" | "--help" | "-h"] | ["routine" | "tasks" | "task" | "agent", "help"] => {
            println!("{USAGE}");
            return Some(0);
        }
        ["routine" | "tasks" | "task" | "agent", rest @ ..] if rest.iter().any(|word| matches!(*word, "--help" | "-h")) => {
            println!("{USAGE}");
            return Some(0);
        }
        ["routine", "next", rest @ ..] => next(rest),
        ["routine", "start", rest @ ..] => start(rest),
        ["routine", "done", rest @ ..] => finish(rest),
        ["routine", "update", rest @ ..] => update(rest),
        ["tasks" | "task", "add", rest @ ..] => add_task(rest),
        ["tasks" | "task", "start", rest @ ..] => task_progress("start", rest, mark_started),
        ["tasks" | "task", "done", rest @ ..] => task_progress("done", rest, mark_done),
        ["agent", "connected", rest @ ..] => connected(rest),
        ["routine" | "tasks" | "task" | "agent", ..] => {
            eprintln!("{USAGE}");
            return Some(2);
        }
        _ => return None,
    };
    Some(match done {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("{e}");
            1
        }
    })
}

/// The values of the options in `words`, in order, and the words that are none.
struct Options<'a> {
    pairs: Vec<(&'a str, &'a str)>,
    rest: Vec<&'a str>,
    flags: Vec<&'a str>,
}

fn options<'a>(words: &[&'a str], flags: &[&str]) -> Result<Options<'a>> {
    let (mut pairs, mut rest, mut on) = (vec![], vec![], vec![]);
    let mut words = words.iter();
    while let Some(&word) = words.next() {
        if flags.contains(&word) {
            on.push(word);
        } else if word.starts_with("--") {
            let value = words.next().ok_or_else(|| format!("{word} needs a value"))?;
            pairs.push((word, *value));
        } else {
            rest.push(word);
        }
    }
    Ok(Options { pairs, rest, flags: on })
}

impl<'a> Options<'a> {
    fn all(&self, name: &str) -> Vec<&'a str> {
        self.pairs.iter().filter(|(n, _)| *n == name).map(|(_, v)| *v).collect()
    }

    fn one(&self, name: &str) -> Result<Option<&'a str>> {
        match self.all(name).as_slice() {
            [] => Ok(None),
            [value] => Ok(Some(value)),
            _ => Err(format!("{name} can only be given once")),
        }
    }

    /// The workspace it's about: the first, unless it says which.
    fn workspace(&self) -> Result<i64> {
        self.one("--workspace")?.map_or(Ok(FIRST), |id| id.parse().map_err(|_| format!("{id} isn't a workspace's number")))
    }

    /// The files given as artifacts, each by its file name.
    fn artifacts(&self) -> Result<Vec<Artifact>> {
        self.all("--artifact")
            .into_iter()
            .map(|file| {
                let name = Path::new(file).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                Ok(Artifact { name, content: read(file)? })
            })
            .collect()
    }

    fn suggestions(&self) -> Result<Option<Vec<NewSuggestion>>> {
        self.one("--suggestions")?.map(|file| suggestions(&read(file)?).map_err(|e| format!("{file}: {e}"))).transpose()
    }

    /// Refuses what isn't one of `known`, which is likely a typo.
    fn only(&self, known: &[&str]) -> Result<()> {
        match self.pairs.iter().find(|(n, _)| !known.contains(n)) {
            Some((name, _)) => Err(format!("roshi doesn't know {name}. See roshi help.")),
            None => Ok(()),
        }
    }
}

fn read(file: &str) -> Result<String> {
    let mut text = String::new();
    if file == "-" {
        std::io::stdin().read_to_string(&mut text).map_err(|e| format!("Standard input: {e}"))?;
        return Ok(text);
    }
    std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))
}

fn next(words: &[&str]) -> Result<()> {
    let options = options(words, &["--json"])?;
    options.only(&["--model", "--workspace"])?;
    if let Some(word) = options.rest.first() {
        return Err(format!("roshi routine next takes no {word}. See roshi help."));
    }
    let model = options.one("--model")?.ok_or("Say which model does the routine, with --model.")?;
    let workspace = options.workspace()?;
    let store = Store::open(workspace)?;
    let json = options.flags.contains(&"--json");
    let (task, run) = match store.next_task(model)? {
        Next::Run(task, run) => (task, run),
        Next::Full { open, limit } => {
            if json {
                println!("{}", json!({ "run": null, "why": "full" }));
            } else {
                println!("Nothing is due: {open} runs are open, and {limit} may be. A run is open until its result is reviewed in Roshi.");
            }
            return Ok(());
        }
        Next::Nothing => {
            if json {
                println!("{}", json!({ "run": null, "why": "nothing" }));
            } else {
                println!("Nothing is due: no scheduled time has come, and the queue has no routine without an open run.");
            }
            return Ok(());
        }
    };
    hand_out(&store, workspace, &task, &run, json)
}

fn start(words: &[&str]) -> Result<()> {
    let options = options(words, &["--json"])?;
    options.only(&["--model", "--workspace"])?;
    let id = match options.rest.as_slice() {
        [id] => id.parse::<i64>().map_err(|_| format!("{id} isn't a routine's number"))?,
        [] => return Err("Say which routine to start: roshi routine start <routine> --model <model>".into()),
        [_, word, ..] => return Err(format!("roshi routine start takes no {word}. See roshi help.")),
    };
    let model = options.one("--model")?.ok_or("Say which model does the routine, with --model.")?;
    let workspace = options.workspace()?;
    let store = Store::open(workspace)?;
    let (task, run) = store.start_task(id, model)?;
    hand_out(&store, workspace, &task, &run, options.flags.contains(&"--json"))
}

/// Prints what an agent needs to do the task that a run was started of.
fn hand_out(store: &Store, workspace: i64, task: &Task, run: &Run, json: bool) -> Result<()> {
    let (space, description, group) = whereabouts(store, task)?;
    let memory = store.memory(task.id)?;
    if json {
        // Named as in the app.
        let routine = json!({ "id": task.id, "title": task.title, "instructions": task.agent_prompt, "details": task.notes, "noSuggestions": task.no_suggestions });
        let brief = json!({
            // A number where it always was one.
            "run": if workspace == FIRST { json!(run.id) } else { json!(run_name(workspace, run.id)) },
            "routine": routine,
            "topic": { "name": space, "description": description },
            "group": group,
            // For this run alone, unlike the instructions and the details.
            "message": Some(&run.message).filter(|m| !m.is_empty()),
            "memory": memory,
        });
        println!("{brief}");
    } else {
        println!("{}", brief(task, &run_name(workspace, run.id), &space, &description, group.as_deref(), &run.message, memory.as_deref()));
    }
    Ok(())
}

/// The task's problem space, with its description, and its group if it has one.
fn whereabouts(store: &Store, task: &Task) -> Result<(String, String, Option<String>)> {
    let (space, description) = sql(store.conn.query_row("SELECT name, question FROM spaces WHERE id = ?1", [task.space_id], |r| Ok((r.get(0)?, r.get(1)?))))?;
    let group = match task.group_id {
        Some(id) => sql(store.conn.query_row("SELECT name FROM task_groups WHERE id = ?1", [id], |r| r.get(0)).optional())?,
        None => None,
    };
    Ok((space, description, group))
}

/// What an agent reads: what the task is about, how to do it, what you told this run, what earlier runs left for it, and how to hand it in.
fn brief(task: &Task, run: &str, space: &str, description: &str, group: Option<&str>, message: &str, memory: Option<&str>) -> String {
    let mut text = format!("Run {run} of “{}”\n", task.title);
    text += &format!("Topic: {space}\n");
    if let Some(group) = group {
        text += &format!("Group: {group}\n");
    }
    if !description.is_empty() {
        text += &format!("\nAbout the topic:\n{description}\n");
    }
    if !task.agent_prompt.is_empty() {
        text += &format!("\nWhat to do:\n{}\n", task.agent_prompt);
    }
    if !task.notes.is_empty() {
        text += &format!("\nDetails:\n{}\n", task.notes);
    }
    if !message.is_empty() {
        text += &format!("\nMessage from the user, for this run only:\n{message}\n");
    }
    if let Some(memory) = memory {
        text += &format!("\nMemory, which earlier runs of this routine left for you:\n{memory}\n");
    }
    text += &format!(
        "\nWhen it's done, hand in what came out:\n  roshi routine done {run} --result result.md\n"
    );
    text += if task.no_suggestions {
        "Add --artifact page.html for each HTML page it made. The user doesn't want suggested tasks from this\nroutine, so leave out --suggestions.\n"
    } else {
        "Add --artifact page.html for each HTML page it made, and --suggestions suggestions.json for tasks\n\
        it suggests to the user: [{\"title\": \"…\", \"description\": \"Markdown\", \"priority\": \"high\"}]\n"
    };
    text += "\n\
        The next run of this routine starts without knowing anything of this one. Decide what it will need, such\n\
        as which items you already looked at, so that it doesn't do them again, or how far you got. Write that\n\
        to a file and add --memory memory.md. ";
    text += match memory {
        Some(_) => "It replaces the memory above, so keep what still matters of that and\ndrop the rest. Without --memory, it stays as it is.",
        None => "If it needs nothing, leave --memory out.",
    };
    text += &format!(
        "\n\n\
        If the user asks you about the report after you handed it in, and the answer belongs in it, update it. The\n\
        file replaces the whole result, and --artifact, --suggestions and --memory work here too:\n  roshi routine update {run} --result result.md"
    );
    if task.schedule.is_some() {
        text += &format!(
            "\n\nIf there's nothing new that's worth the user's time, don't write a report. Hand in like this instead, with\n\
            --memory as above, and the user doesn't have to review it:\n  roshi routine done {run} --nothing-new"
        );
    }
    text
}

fn finish(words: &[&str]) -> Result<()> {
    let options = options(words, &["--nothing-new"])?;
    let nothing_new = options.flags.contains(&"--nothing-new");
    options.only(&["--result", "--artifact", "--suggestions", "--memory"])?;
    let (name, (workspace, id)) = match options.rest.as_slice() {
        [name] => (*name, parse_run(name).ok_or_else(|| format!("{name} isn't a run's number"))?),
        [] => return Err("Say which run is done: roshi routine done <run> --result <file>".into()),
        [_, word, ..] => return Err(format!("roshi routine done takes no {word}. See roshi help.")),
    };
    if nothing_new && !(options.all("--artifact").is_empty() && options.all("--suggestions").is_empty()) {
        return Err("With --nothing-new nobody looks at what came out. Leave it out to hand in artifacts or suggested tasks.".into());
    }
    let result = match options.one("--result")? {
        Some(file) => read(file)?,
        None if nothing_new => "Nothing new.".into(),
        None => return Err("Hand in the result with --result <file>, or --result - to read it from standard input.".into()),
    };
    let artifacts = options.artifacts()?;
    let suggestions = options.suggestions()?.unwrap_or_default();
    let memory = options.one("--memory")?.map(read).transpose()?;
    let store = Store::open(workspace)?;
    // Said plainly, since an agent that gets it wrong reads this.
    let before = store.run(id)?;
    if before.completed_at.is_some() {
        return Err(format!("Run {name} is already done"));
    }
    let expired = now_ms() - before.started_at > store.settings()?.run_expiry_minutes * 60 * 1000;
    let run = store.complete_run(id, &result, &artifacts, &suggestions, memory.as_deref())?;
    if nothing_new {
        store.set_run_reviewed(id, true)?;
    }
    let mut done = format!("Run {name} is done");
    let counts: Vec<String> = [(run.artifacts.len(), "artifact"), (run.suggestions.len(), "suggested task")]
        .into_iter()
        .filter(|(n, _)| *n > 0)
        .map(|(n, what)| format!("{n} {what}{}", if n == 1 { "" } else { "s" }))
        .collect();
    if !counts.is_empty() {
        done += &format!(", with {}", counts.join(" and "));
    }
    done += ".";
    if run.memory.is_some() {
        done += " The routine's next run gets the memory you left.";
    }
    if expired {
        done += " It had expired, so its routine may have been handed out again meanwhile.";
    }
    println!("{done}");
    Ok(())
}

fn update(words: &[&str]) -> Result<()> {
    let options = options(words, &[])?;
    options.only(&["--result", "--artifact", "--suggestions", "--memory"])?;
    let (name, (workspace, id)) = match options.rest.as_slice() {
        [name] => (*name, parse_run(name).ok_or_else(|| format!("{name} isn't a run's number"))?),
        [] => return Err("Say which run's report to update: roshi routine update <run> --result <file>".into()),
        [_, word, ..] => return Err(format!("roshi routine update takes no {word}. See roshi help.")),
    };
    if options.pairs.is_empty() {
        return Err("Say what to change, with --result, --artifact, --suggestions or --memory.".into());
    }
    let result = options.one("--result")?.map(read).transpose()?;
    let artifacts = options.artifacts()?;
    let suggestions = options.suggestions()?;
    let memory = options.one("--memory")?.map(read).transpose()?;
    let store = Store::open(workspace)?;
    if store.run(id)?.completed_at.is_none() {
        return Err(format!("Run {name} isn't done yet. Hand it in with roshi routine done {name} --result <file>"));
    }
    store.update_run(id, result.as_deref(), &artifacts, suggestions.as_deref(), memory.as_deref())?;
    println!("The report of run {name} is updated.");
    Ok(())
}

fn add_task(words: &[&str]) -> Result<()> {
    let options = options(words, &[])?;
    options.only(&["--description", "--priority", "--workspace"])?;
    let title = match options.rest.as_slice() {
        [title] => required(title, "The title")?,
        [] => return Err("Say what the task is: roshi tasks add <title>".into()),
        _ => return Err("roshi tasks add takes one title. Put it in quotes, as in roshi tasks add \"Buy rice\".".into()),
    };
    let priority = options.one("--priority")?.map_or(Ok(0), priority_named)?;
    let workspace = options.workspace()?;
    let description = match options.one("--description")? {
        Some("-") => read("-")?,
        text => text.unwrap_or_default().to_string(),
    };
    let item = Store::open(workspace)?.save_action_item(None, &title, &description, priority)?;
    println!("“{}” is added as task {}.", item.title, item.id);
    Ok(())
}

/// `roshi tasks start` and `roshi tasks done`, which `mark` the task with the number that's given.
fn task_progress(command: &str, words: &[&str], mark: fn(&Store, i64) -> Result<String>) -> Result<()> {
    let options = options(words, &[])?;
    options.only(&["--workspace"])?;
    let id = match options.rest.as_slice() {
        [id] => id.parse::<i64>().map_err(|_| format!("{id} isn't a task's number"))?,
        [] => return Err(format!("Say which task: roshi tasks {command} <task>")),
        [_, word, ..] => return Err(format!("roshi tasks {command} takes no {word}. See roshi help.")),
    };
    println!("{}", mark(&Store::open(options.workspace()?)?, id)?);
    Ok(())
}

/// Marks an action item as in progress and says so. One that's done stays done: only the user opens it again.
fn mark_started(store: &Store, id: i64) -> Result<String> {
    let item = store.action_item(id)?;
    if item.done_at.is_some() {
        return Err(format!("“{}” is already done. The user can open it again in Roshi.", item.title));
    }
    if item.started_at.is_some() {
        return Ok(format!("“{}” was already in progress.", item.title));
    }
    store.set_action_item_progress(id, Progress::InProgress)?;
    Ok(format!("“{}” is in progress.", item.title))
}

/// Marks an action item as done and says so. One that is already keeps the time it was.
fn mark_done(store: &Store, id: i64) -> Result<String> {
    let item = store.action_item(id)?;
    if item.done_at.is_some() {
        return Ok(format!("“{}” was already done.", item.title));
    }
    store.set_action_item_progress(id, Progress::Done)?;
    Ok(format!("“{}” is done.", item.title))
}

fn connected(words: &[&str]) -> Result<()> {
    let options = options(words, &[])?;
    options.only(&["--pace", "--workspace"])?;
    if let Some(word) = options.rest.first() {
        return Err(format!("roshi agent connected takes no {word}. Put the pace in quotes, as in --pace \"every hour\"."));
    }
    let pace = options.one("--pace")?.ok_or("Say how often you do a routine, as in --pace \"every hour\".")?;
    let agent = Store::open(options.workspace()?)?.connect_agent(pace)?;
    println!("Roshi knows that you do a routine {}.", agent.pace);
    Ok(())
}

/// A priority as Linear numbers it, by its name.
fn priority_named(name: &str) -> Result<i64> {
    match name.to_lowercase().as_str() {
        "none" | "no priority" => Ok(0),
        "urgent" => Ok(1),
        "high" => Ok(2),
        "medium" => Ok(3),
        "low" => Ok(4),
        _ => Err(format!("“{name}” isn't a priority: say urgent, high, medium, low or none")),
    }
}

/// Suggested action items as an agent writes them, with a priority by name or as Linear numbers it.
fn suggestions(text: &str) -> Result<Vec<NewSuggestion>> {
    let list: Vec<Value> = serde_json::from_str(text).map_err(|e| format!("This isn't a JSON list: {e}"))?;
    list.into_iter()
        .map(|item| {
            let text = |key: &str| item.get(key).and_then(Value::as_str).map(str::to_string);
            let priority = match item.get("priority") {
                None | Some(Value::Null) => 0,
                Some(Value::Number(n)) => n.as_i64().ok_or_else(|| format!("{n} isn't a priority"))?,
                Some(Value::String(name)) => priority_named(name)?,
                Some(other) => return Err(format!("{other} isn't a priority")),
            };
            let title = text("title").ok_or("Each task needs a title")?;
            Ok(NewSuggestion { title, description: text("description").unwrap_or_default(), priority })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_suggestions_as_agents_write_them() {
        let read = suggestions(r#"[{"title": "Fix it", "description": "Why", "priority": "High"}, {"title": "Look", "priority": 4}, {"title": "Later"}]"#).unwrap();
        let read: Vec<_> = read.iter().map(|s| (s.title.as_str(), s.description.as_str(), s.priority)).collect();
        assert_eq!(read, [("Fix it", "Why", 2), ("Look", "", 4), ("Later", "", 0)]);
        assert!(suggestions(r#"[{"title": "Fix", "priority": "soon"}]"#).is_err());
        assert!(suggestions(r#"[{"description": "No title"}]"#).is_err());
        assert!(suggestions(r#"{"title": "Not a list"}"#).is_err());
    }

    #[test]
    fn an_agent_reads_what_the_problem_space_is_about() {
        let path = std::env::temp_dir().join(format!("roshi-brief-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let store = Store::open_at(&path).unwrap();
        let space = store.save_space(None, "Activation", "Two conditions:\n- weak\n- strong", "gray").unwrap();
        let bare = store.save_space(None, "Payment", "", "gray").unwrap();
        let read = |space_id, prompt| {
            let task = store.save_task(None, space_id, None, "Chart", "", prompt).unwrap();
            let run = store.start_run(task.id, "model").unwrap();
            let (space, description, group) = whereabouts(&store, &task).unwrap();
            brief(&task, &run_name(FIRST, run.id), &space, &description, group.as_deref(), "", None)
        };
        let text = read(space.id, "Make a chart.");
        assert!(text.contains("Topic: Activation\n\nAbout the topic:\nTwo conditions:\n- weak\n- strong\n\nWhat to do:\nMake a chart.\n"), "{text}");
        let text = read(bare.id, "Make a chart.");
        assert!(text.contains("Topic: Payment\n\nWhat to do:\nMake a chart.\n"), "{text}");
        // Without instructions, the title says it all.
        let text = read(bare.id, "");
        assert!(text.contains("of “Chart”\nTopic: Payment\n\nWhen it's done"), "{text}");
        drop(store);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn an_agent_reads_what_earlier_runs_left() {
        let path = std::env::temp_dir().join(format!("roshi-brief-memory-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let store = Store::open_at(&path).unwrap();
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = store.save_task(None, space, None, "Watch", "", "Watch ten.").unwrap();
        let run = store.start_run(task.id, "model").unwrap();
        let text = brief(&task, &run_name(2, run.id), "A", "", None, "", None);
        // As it has to be handed in, or the result would go to the first workspace.
        assert!(text.starts_with("Run 2-1 of") && text.contains("roshi routine done 2-1 --result"), "{text}");
        assert!(text.ends_with("roshi routine update 2-1 --result result.md"), "{text}");
        assert!(!text.contains("earlier runs") && text.contains("--memory memory.md. If it needs nothing"), "{text}");
        let text = brief(&task, "2-1", "A", "", None, "", Some("Watched: s1"));
        assert!(!text.contains("--nothing-new") && !text.contains("Message from"), "{text}");
        let told = brief(&task, "2-1", "A", "", None, "Skip phones", Some("Watched: s1"));
        assert!(told.contains("Watch ten.\n\nMessage from the user, for this run only:\nSkip phones\n\nMemory, which"), "{told}");
        let schedule = crate::schedule::Schedule { days: vec![7], times: vec!["09:00".into()] };
        let scheduled = store.set_task_schedule(task.id, Some(&schedule)).unwrap();
        let handed = brief(&scheduled, "2-1", "A", "", None, "", None);
        assert!(handed.ends_with("roshi routine done 2-1 --nothing-new"), "{handed}");
        assert!(handed.contains("--suggestions suggestions.json for tasks\nit suggests to the user: [{\"title\""), "{handed}");
        let without = brief(&store.set_task_no_suggestions(task.id, true).unwrap(), "2-1", "A", "", None, "", None);
        assert!(without.contains("leave out --suggestions.\n\nThe next run") && !without.contains("suggestions.json"), "{without}");
        assert!(text.contains("left for you:\nWatched: s1\n\nWhen it's done") && text.contains("It replaces the memory above"), "{text}");
        drop(store);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn an_agent_says_how_far_a_task_is() {
        let path = std::env::temp_dir().join(format!("roshi-todo-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let store = Store::open_at(&path).unwrap();
        let id = store.save_action_item(None, "Fix it", "", 0).unwrap().id;
        assert_eq!(mark_started(&store, id).unwrap(), "“Fix it” is in progress.");
        let started_at = store.action_item(id).unwrap().started_at;
        assert!(started_at.is_some());
        assert_eq!(mark_started(&store, id).unwrap(), "“Fix it” was already in progress.");
        assert_eq!(mark_done(&store, id).unwrap(), "“Fix it” is done.");
        let done_at = store.action_item(id).unwrap().done_at;
        assert!(done_at.is_some());
        assert_eq!(mark_done(&store, id).unwrap(), "“Fix it” was already done.");
        assert_eq!(store.action_item(id).unwrap().done_at, done_at);
        // Nor does starting it again undo that.
        assert!(mark_started(&store, id).is_err());
        assert_eq!(store.action_item(id).unwrap().done_at, done_at);
        assert!(mark_done(&store, 999).is_err() && mark_started(&store, 999).is_err());
        drop(store);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn tells_commands_from_opening_the_app() {
        let args = |words: &[&str]| words.iter().map(|w| w.to_string()).collect::<Vec<_>>();
        assert_eq!(run(&args(&[])), None);
        assert_eq!(run(&args(&["-psn_0_12345"])), None);
        assert_eq!(run(&args(&["help"])), Some(0));
        assert_eq!(run(&args(&["task", "help"])), Some(0));
        assert_eq!(run(&args(&["routine", "next", "--help"])), Some(0));
        assert_eq!(run(&args(&["routine", "later"])), Some(2));
        assert_eq!(run(&args(&["routine", "next"])), Some(1));
        assert_eq!(run(&args(&["routine", "start", "12"])), Some(1));
        assert_eq!(run(&args(&["routine", "done", "12"])), Some(1));
        assert_eq!(run(&args(&["routine", "update"])), Some(1));
        assert_eq!(run(&args(&["routine", "update", "12"])), Some(1));
        assert_eq!(run(&args(&["routine", "update", "12", "--help"])), Some(0));
        assert_eq!(run(&args(&["tasks", "add", "--help"])), Some(0));
        assert_eq!(run(&args(&["tasks", "add"])), Some(1));
        assert_eq!(run(&args(&["tasks", "add", " "])), Some(1));
        assert_eq!(run(&args(&["tasks", "add", "Buy", "rice"])), Some(1));
        assert_eq!(run(&args(&["tasks", "add", "Buy rice", "--priority", "soon"])), Some(1));
        assert_eq!(run(&args(&["tasks", "add", "Buy rice", "--due", "today"])), Some(1));
        assert_eq!(run(&args(&["tasks", "done", "--help"])), Some(0));
        assert_eq!(run(&args(&["tasks", "later"])), Some(2));
        assert_eq!(run(&args(&["tasks", "done"])), Some(1));
        assert_eq!(run(&args(&["tasks", "done", "x"])), Some(1));
        assert_eq!(run(&args(&["tasks", "start"])), Some(1));
        assert_eq!(run(&args(&["tasks", "start", "x"])), Some(1));
        assert_eq!(run(&args(&["task", "add"])), Some(1));
        // Only routines are handed out.
        assert_eq!(run(&args(&["task", "next"])), Some(2));
    }
}
