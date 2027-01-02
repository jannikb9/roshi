<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="96" alt="Roshi app icon">
</p>

<h1 align="center">Roshi</h1>

<p align="center">
  <b>A queue of routines for your coding agent.</b><br>
  It keeps looking into things while you do something else. You review what it found.
</p>

<p align="center">
  <a href="https://github.com/jannikb9/roshi/releases/latest"><img src="https://img.shields.io/github/v/release/jannikb9/roshi" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/jannikb9/roshi" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="macOS on Apple Silicon and Intel">
</p>

<p align="center">
  <a href="docs/roshi.mp4"><img src="docs/roshi.webp" alt="A short video: routines are put on a board, an agent takes them one after the other, and you read its report, add a suggested task and leave a message for the next run."></a>
</p>

Roshi is a free, open-source macOS app for the work you'd like an agent to do again and again: watch session recordings, group support questions, hunt flaky tests, read competitors' changelogs. You write each one down as a **routine**. Your agent wakes up on a schedule, takes the next routine, and hands in a **report** with suggested tasks. You keep what's worth doing.

The scheduled setup is made for **Claude Code** in the Claude desktop app. Any other agent that can run a shell command on your Mac can use the `roshi` command too.

<img src="docs/queue.jpg" alt="Roshi's queue: reports to review, a routine in progress, routines on a schedule and what comes next. The open report says that a button stays disabled after autofill in 4 of 10 sessions, and suggests two tasks.">

<sub>The data in the video and the pictures is made up.</sub>

## Why not just a scheduled prompt?

One scheduled prompt is fine. With ten, you get ten schedules, reports scattered over ten sessions, and an agent that finds the same thing every morning.

- **One schedule, many routines.** The agent asks Roshi what's next. Smart order prefers routines that led to tasks lately and those that have waited long. You can also order them yourself, or give one its own days and times.
- **Each run knows where the last one stopped.** An agent leaves a short memory for the routine's next run, such as which recordings it already watched.
- **You can steer the next run.** Leave a message on a routine or while you review its report. Only the next run gets it, and the routine's description stays as it is.
- **It stops when you're behind.** Once five runs are open, the queue waits until you review one. You can change that number. Routines with their own times still run.
- **Reports become work.** Each can suggest tasks with a priority. Keep one with a click, and turn it into a Linear ticket if you use Linear. **Delegate** copies a prompt that has an agent do it. The agent marks it as in progress, and asks you before it marks it as done.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/jannikb9/roshi/main/install.sh | sh
```

This puts Roshi in Applications and the `roshi` command in `~/.local/bin`. It runs on macOS, on Apple Silicon and Intel. Roshi offers new versions itself. If you have 0.1.0, run this once more to get there.

The app isn't notarized by Apple. The installer avoids the warning that macOS shows for such apps when a browser downloaded them. If you'd rather not run it, you can [read it](install.sh) or [build Roshi yourself](CONTRIBUTING.md).

## Your first routine

1. **Create a topic** (<kbd>S</kbd>), such as “Codebase”, and say in a line what you want to know about it. Agents read that too.
2. **Add a routine** (<kbd>R</kbd>) and write in its description what the agent should do. Here's one to start with:

   ```text
   Look through the last 50 CI runs of <owner>/<repo> for a test that failed and then passed
   on the same commit. Pick one that isn't in your memory. Explain why it's flaky, with the
   lines that cause it, and suggest a fix as a task. Don't change any code.
   ```

3. **Try it once.** In the queue (<kbd>Q</kbd>), click **Run** next to it and paste the prompt into Claude Code.
4. **Review the report.** Add the suggested tasks you want, then mark it as reviewed.
5. **Let it run by itself.** Click **Connect agent**, pick how often, and paste the prompt into a Claude Code session in the Claude app. It creates one scheduled task there, which does one routine each time.

<details>
<summary>More routines to copy</summary>

**Group support questions**

```text
Read the support conversations that are new since your last run. Group them by what people
wanted, with counts and two links each. Suggest a task only for what came up more than twice.
Remember the time of the last conversation you read.
```

**Check dependencies for security fixes**, on weekdays at 8:00

```text
List known vulnerabilities in the dependencies of <repo> that a newer version fixes. For each,
say whether our code reaches the vulnerable part. Remember which you reported. If there's
nothing new, hand in with --nothing-new.
```

**Read competitors' changelogs**, on Mondays at 9:00

```text
Read what <company> and <company> released since your last run. Report what matters for us and
why, in at most ten lines. Remember the newest entry of each.
```

**Compare the docs with the code**

```text
Pick a page in <docs folder> that you haven't checked yet. Compare what it says with the code.
Suggest a task for each statement that's wrong. Remember which pages you checked.
```

</details>

What an agent can reach is up to the agent. For recordings, analytics or support conversations it needs the tools for them, such as an MCP server.

<img src="docs/board.jpg" alt="Roshi's board: the topics Checkout, Support, Codebase and Market, with groups of routines in them. Cards say which routine is in progress, waits for a review or is next.">

## Questions

### Does my data leave my Mac?

Roshi has no account, no server and no analytics. Boards and reports are in a database on your Mac. It contacts GitHub to check for new versions, and Linear only if you connect it; that login is in your keychain. What your agent sends to its model is up to the agent.

### Does Roshi run the agent?

No. It decides what's next and keeps what came out. Claude's own scheduled task wakes the agent, on your plan and with the permissions you gave it, while the Claude app is open and your Mac is awake.

### What does it cost?

Roshi is free, under the MIT license. Each run uses your agent's plan or API credit, so start with a slow schedule and a few routines.

### Can I use Codex, Cursor or another agent?

Yes, if it can run a shell command on your Mac. Have it run `roshi routine next --model <model>` and do what that prints. **Connect agent** only writes a prompt for Claude, so you schedule others yourself.

### Does it run on Windows or Linux?

No, on macOS only.

## The `roshi` command

| Command | What it does |
| --- | --- |
| `roshi routine next --model <model>` | Starts a run of the next routine and prints what to do |
| `roshi routine start <routine> --model <model>` | The same for one routine, wherever it is in the queue |
| `roshi routine done <run> --result <file>` | Hands in the report, a Markdown file |
| `roshi routine done <run> --nothing-new` | Hands in a run that found nothing worth your time |
| `roshi routine update <run> --result <file>` | Changes a report that was handed in, such as after you asked about it |
| `roshi tasks add <title>` | Adds a task to yours, with `--description` and `--priority` if you like |
| `roshi tasks start <task>` | Marks one of your tasks as in progress |
| `roshi tasks done <task>` | Marks one of your tasks as done, once you confirmed it |
| `roshi agent connected --pace <how often>` | Tells Roshi that an agent is scheduled |

`roshi help` has the options for HTML pages, suggested tasks, memory and workspaces.

## More

<details>
<summary>Workspaces, revisions and exports</summary>

Each workspace has its own board, limits, agent and Linear login, for example one for work and one for yourself. **File → Save…** keeps a copy of the board, and **File → Revisions** restores one, or exports a board to a file that someone else can import. An export has the reports in it too, so look through it before you share it.

</details>

<details>
<summary>Uninstall</summary>

Delete the “Roshi: …” scheduled tasks in the Claude app first. Then delete Roshi from Applications and `~/.local/bin/roshi`. Your boards are in `~/Library/Application Support/dev.jb.roshi`.

</details>

Roshi goes well with [Piccolo](https://github.com/jannikb9/piccolo), which lets you review your agent's code before it's pushed.

## License

[MIT](LICENSE). Bugs and ideas are welcome as [issues](https://github.com/jannikb9/roshi/issues), and [CONTRIBUTING.md](CONTRIBUTING.md) says how to build Roshi.
