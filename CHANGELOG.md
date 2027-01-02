# Changelog

What's new in each release, for people using the app: Roshi shows the sections newer than the
installed version when it offers an update, and the release's page on GitHub shows its own.

## Unreleased

- **Delegate a task to an agent**: **Delegate** in the list of tasks copies a prompt to paste into Claude Code. The agent marks the task as in progress, does it, asks you whether it's completed, and then marks it as done in Roshi.
- **Tasks in progress**: they're at the top of the list. Change how far a task is next to its priority, or with `roshi tasks start` and `roshi tasks done`.
- **Where Linear tickets start**: pick the status that new ones get, such as Backlog, and a priority for all of them if it shouldn't be the task's. Both are in Settings, for each workspace.
- **One description per routine**: what a routine is about and what the agent should do are written in one place, on its card or in the queue. Instructions you already wrote are now at the end of the description.
- **No Linear, no reminder**: dismiss the line below a task that offers to connect Linear, for each workspace. Settings still has it.
- **A quieter card**: a message for a routine's next run is an icon on its card. Point at it to read the message, click it to change it, or write one from the routine's menu.
- **A routine's place in the queue**: its card on the board shows it as a stack, with a layer for each place, and the next one has an icon of its own. Point at it to see the number.
- **A simpler queue**: it's the order your routines run in, and no longer counts open runs or splits the list by them. The limit is in Settings.
- **A switch to enable a routine**: it's at the top of the routine's menu on the board, where Disable was further down.
- **Deleting asks in a dialog**: it names what you're about to delete and says what goes with it, everywhere in the app.
- **No more leftovers**: a routine with a long description no longer leaves part of its card on the board after you've edited it.
- **Reports can be updated**: ask the agent about its report, and it can put the answer in with `roshi routine update`. Tasks you already added stay.
- **Add a task from the command line**: `roshi tasks add "Buy rice"`, with a description and a priority if you like. Agents can use it too.
- **`--json` says what the app says**: `roshi routine next` and `roshi routine start` now give a `topic` instead of a `problemSpace`, and the routine's `description` instead of its `prompt` and `notes`. The copy of the routine under `task` is gone. If a script of yours reads them, change it there.
- **Writing stays still**: a message, a description or a note no longer jumps up and down with each key.
- **Topics in the run history**: each run shows its routine's topic and group, so that routines with the same name can be told apart.

## 0.2.0 — 2026-12-29

- **A message for the next run**: tell a routine's next run something without changing its instructions, on the board, in the queue or while you review a report. Only that run gets it.
- **Routines without suggested tasks**: turn them off for a routine that has nothing to follow up on, like a food plan, in its menu on the board or in the queue.
- **Notes as speech bubbles**: drag a note's right edge to make it wider or narrower, or double-click it to go back.
- **Routines without instructions**: they're in the queue too, as a title and details can be enough. Disable one that isn't ready.
- **A tidier list of tasks**: suggested tasks are folded below your own, and a Linear ticket's number or link can be copied with a click.
- **Updates in the app**: Roshi checks GitHub for a new version, shows what's new, and installs it when you say so. **Check for Updates…** in the Roshi menu does it right away.

## 0.1.0 — 2026-12-28

The first public release.

- **A board of routines**: topics, groups and notes, with instructions in Markdown for the agent.
- **A queue**: agents take the next routine with `roshi routine next`. Smart order puts first what led to tasks lately, and routines can have days and times of their own.
- **Reports to review**: a written result, HTML pages, suggested tasks, and a memory for the routine's next run. Agents pause once too many wait for you.
- **Tasks**: keep the suggestions worth doing, and turn them into Linear tickets.
- **Workspaces, revisions and exports**: separate boards with agents of their own, copies to go back to, and files to share.
