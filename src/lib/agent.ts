/** The prompts that get an agent to work: you paste them into Claude. */
import type { ActionItem, Task, Workspace } from "../types";

const ROSHI = "/Applications/Roshi.app/Contents/MacOS/roshi";

/** The scheduled task's ID in Claude. The first workspace has the one from before there were others, whose schedules go on. */
const scheduleId = (workspace: Pick<Workspace, "id">) => (workspace.id === "1" ? "roshi-next-task" : `roshi-next-task-${workspace.id}`);

/** What Claude lists the scheduled task as. It follows the workspace's name, which the ID can't: with another ID it would be another task. */
const scheduleTitle = (workspace: Pick<Workspace, "name">) => `Roshi: ${workspace.name}`;

/** How to find the scheduled task in Claude. One from before they had titles is listed by its ID. */
export const scheduleName = (workspace: Workspace) => `“${scheduleTitle(workspace)}” (${scheduleId(workspace)})`;

const steps = (start: string, otherwise: string) => `1. Run: ${ROSHI} ${start} --model <your model ID>
   ${otherwise}
2. Do what it prints. Keep files you make in a new temporary folder.
3. Hand in the result the way it describes, with ${ROSHI} in place of roshi.

If you can't finish the routine, hand in what you found and what stopped you.`;

/**
 * Schedules an agent for a workspace, in three parts: the one in the middle is the schedule. The
 * task's ID stays the same, so that pasting it again changes the schedule there is. At the end the
 * agent says that it's scheduled, which is how Roshi knows.
 */
export const schedulePrompt = (workspace: Workspace, pace: string, cron: string): [string, string, string] => [
  `Set up a local scheduled task that works through the routines in my Roshi workspace “${workspace.name}”, or update it if I already have it.

Task ID: ${scheduleId(workspace)}
Title: ${scheduleTitle(workspace)}
`,
  `Schedule: ${pace} (cron ${cron}, my local time)`,
  `

First look for exactly that ID in my scheduled tasks. If it's there, change its schedule and title to the ones above, and its instructions if they differ from those below. Otherwise create it. Never make a second one. Leave scheduled tasks with other IDs alone: they're for other workspaces.

It has to run on this Mac. A cloud task can't reach Roshi's data, and a /loop ends with its session.

Instructions for each run:
"""
Do the next routine in Roshi's queue. Do one routine, then stop.

${steps(`routine next --workspace ${workspace.id}`, "If it says nothing is due, stop there.")}
"""

Once it's scheduled, and only then, let Roshi know:
${ROSHI} agent connected --workspace ${workspace.id} --pace "${pace}"

Then tell me when it runs next, and remind me to use Run now once, so I can approve the tools it needs.`,
];

/** Has one routine done now, wherever it is in the queue. */
export const runPrompt = (workspace: Workspace, task: Pick<Task, "id" | "title">) => `Do the routine “${task.title}” from my Roshi workspace “${workspace.name}” now. This has to run on this Mac, where Roshi's data is.

${steps(`routine start ${task.id} --workspace ${workspace.id}`, "If it doesn't start the routine, tell me why and stop there.")}`;

/** Has one action item done now. The agent says when it starts. Whether it's done is for you to say, so it asks before it tells Roshi. */
export const delegatePrompt = (workspace: Workspace, item: Pick<ActionItem, "id" | "title" | "description" | "ticket">) => `Do this task from my Roshi workspace “${workspace.name}”.

Task: ${item.title}${item.ticket ? `\nLinear ticket: ${item.ticket.name}, ${item.ticket.url}` : ""}${item.description ? `\n\n"""\n${item.description}\n"""` : ""}

Before you start, mark it as in progress in Roshi:
${ROSHI} tasks start ${item.id} --workspace ${workspace.id}

When you think it's done, tell me what you did and ask me to confirm that the task is completed. Wait for my answer. If something is missing, keep working on it and ask me again.

Once I've confirmed, and only then, mark it as done in Roshi:
${ROSHI} tasks done ${item.id} --workspace ${workspace.id}

If you can't finish the task, tell me what stopped you and leave it in progress in Roshi.`;
