import { Bot, CalendarClock, Check, Compass, GripVertical, History, Maximize2, Minimize2, Play, Power, PowerOff, Scan } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { runPrompt } from "../lib/agent";
import { dayAndTime, scheduleText } from "../lib/schedule";
import { cn, plural, runState, timeAgo } from "../lib/utils";
import { focusedSpace, useStore } from "../store";
import type { DueOrder, DueTask, Run, ScheduledTask, Task } from "../types";
import { ConnectAgentButton } from "./ConnectAgent";
import { SaveError } from "./Dialogs";
import { Markdown, firstLine } from "./Markdown";
import { expiryText, RunDetail, RunIcon, UsefulMark } from "./RunHistory";
import { Ghost, useDrag } from "./useDrag";
import { Button, IconButton, Tooltip } from "./ui";
import { listTitle, TaskPlace, ViewHeader } from "./ViewHeader";

const orders: [DueOrder, string, string][] = [
  [
    "smart",
    "Smart",
    "Routines whose runs led to tasks lately come first, and the longer a routine has waited, the higher it gets. Every fifth routine explores the one that hasn't run in the longest time.",
  ],
  ["manual", "Manual", "In your own order. A routine goes to the end when it runs."],
  ["most-action-items", "Most tasks", "Routines whose runs led to the most tasks first. The top one runs again as soon as it's done."],
  ["least-run", "Least often run", "Routines that ran least often first."],
  ["most-run", "Most often run", "Routines that ran most often first. The top one runs again as soon as it's done."],
];

const ago = (ms: number) => (timeAgo(ms) === "now" ? "just now" : `${timeAgo(ms)} ago`);
/** How well a task did so far, as you judged it: "2 action items · 1 of 3 reports useful". */
const record = (due: DueTask) => `${plural(due.actionItems, "task")} · ${due.useful} of ${plural(due.reports, "report")} useful`;
const row = "mb-0.5 flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left";
const rowLook = (selected: boolean) => (selected ? "bg-bg-active" : "hover:bg-bg-hover");

/** What agents did and you haven't looked at, what they're at, and what they get next: the one on top. */
export function DueTasks() {
  const due = useStore((s) => s.due);
  const at = useStore((s) => s.dueAt);
  const set = useStore((s) => s.set);
  const settings = useStore((s) => s.settings);
  const tasks = useStore((s) => s.tasks);
  const runs = useStore((s) => s.runs);
  const inFocus = useStore(focusedSpace);
  const workspace = useStore((s) => s.workspace);
  const setOrder = useStore((s) => s.setDueOrder);
  const arrange = useStore((s) => s.arrangeDue);
  const disable = useStore((s) => s.setTaskDisabled);
  const list = useRef<HTMLOListElement>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  const taskOf = (id: string) => tasks.find((t) => t.id === id && (!inFocus || t.spaceId === inFocus));
  const inState = (state: "review" | "running") =>
    runs.flatMap((run) => {
      const task = runState(run, settings.runExpiryMinutes) === state && taskOf(run.taskId);
      return task ? [{ run, task }] : [];
    });
  const toReview = inState("review");
  const running = inState("running");
  const all = due && !("error" in due) ? due.tasks : [];
  // Each keeps its place among all of them.
  const queue = all.flatMap((one, index) => {
    const task = taskOf(one.taskId);
    return task ? [{ due: one, index, task }] : [];
  });
  const scheduled = (due && !("error" in due) ? due.scheduled : []).flatMap((one) => {
    const task = taskOf(one.taskId);
    return task ? [{ due: one, task }] : [];
  });
  const pausedUntil = due && !("error" in due) ? due.pausedUntil : null;
  const slots = due && !("error" in due) ? due.slots : 0;
  const order = due && !("error" in due) ? due.order : null;
  const withoutPrompt = tasks.filter((t) => !t.agentPrompt && !t.disabled && (!inFocus || t.spaceId === inFocus)).length;

  const disabled = tasks.filter((t) => t.disabled && (!inFocus || t.spaceId === inFocus));

  const openRuns = [...toReview, ...running];
  const taskId = at && ("taskId" in at ? at.taskId : null);
  const runId = at && ("runId" in at ? at.runId : null);
  const chosenTask = queue.find(({ task }) => task.id === taskId);
  const chosenScheduled = scheduled.find(({ task }) => task.id === taskId);
  // One with a schedule can wait for its next time and have reports to review: it's the one you picked.
  const chosenRun = openRuns.find(({ run }) => run.id === runId || (run.taskId === taskId && !chosenScheduled));
  const shownRun = chosenRun ?? (chosenTask || chosenScheduled ? undefined : openRuns[0]);
  const shownScheduled = shownRun || chosenTask ? undefined : (chosenScheduled ?? scheduled[0]);
  const shownTask = shownRun || shownScheduled ? undefined : (chosenTask ?? queue[0]);

  const report = shownRun !== undefined && shownRun.run.completedAt !== null;
  const reading = useStore((s) => s.reading);
  const wide = reading && report;
  // Once there's no report left to read, the queue is back for good and not just until the next one.
  useEffect(() => {
    if (reading && !report) set({ reading: false });
  }, [reading, report, set]);

  /** Where among those listed a drop at this point puts a task: before the row it's in the upper half of. */
  const placeAt = (from: number, x: number, y: number) => {
    const box = list.current?.getBoundingClientRect();
    if (!box || x < box.left || x > box.right || y < box.top - 24 || y > box.bottom + 24) return null;
    const rows = [...list.current!.querySelectorAll("[data-row]")].map((el) => el.getBoundingClientRect());
    const before = rows.findIndex((r) => y < r.top + r.height / 2);
    const to = before < 0 ? rows.length : before;
    return to === from || to === from + 1 ? null : to;
  };
  /** Puts a task before another of those listed, or after the last of them. The ones not listed keep their order. */
  const move = (id: string, to: number) => {
    const ids = all.map((t) => t.taskId).filter((other) => other !== id);
    const before = queue[to];
    ids.splice(before ? ids.indexOf(before.task.id) : ids.indexOf(queue[queue.length - 1].task.id) + 1, 0, id);
    void arrange(ids);
  };

  return (
    <>
      <ViewHeader title="Queue">
        <OpenRuns />
        <Button className="text-fg-subtle" onClick={() => set({ history: { taskId: null } })}>
          <History className="size-3.5" /> Run history
        </Button>
        <ConnectAgentButton />
      </ViewHeader>
      <div className="@container relative flex min-h-0 flex-1">
        {/* It slides out to the left as wide as it was, so that nothing in it wraps anew, and stays there: J and K still go through it. */}
        <div inert={wide} className={cn("flex shrink-0 justify-end overflow-clip transition-[width] duration-300 ease-out motion-reduce:transition-none", wide ? "w-0" : "w-1/2")}>
          <div className="w-[50cqw] shrink-0 overflow-y-auto border-r border-border-subtle px-3 pt-3 pb-8">
            {toReview.length > 0 && (
              <section className="mb-4">
                <h2 className={listTitle}>To review</h2>
                {toReview.map(({ run, task }) => (
                  <RunRow key={run.id} run={run} task={task} selected={run === shownRun?.run}>
                    <span className="block">done {ago(run.completedAt!)}</span>
                    {run.suggestions.length > 0 && <span className="mt-0.5 block">{plural(run.suggestions.length, "suggestion")}</span>}
                  </RunRow>
                ))}
              </section>
            )}
            {running.length > 0 && (
              <section className="mb-4">
                <h2 className={listTitle}>In progress</h2>
                {running.map(({ run, task }) => (
                  <RunRow key={run.id} run={run} task={task} selected={run === shownRun?.run}>
                    started {ago(run.startedAt)}
                  </RunRow>
                ))}
              </section>
            )}

            {scheduled.length > 0 && (
              <section className="mb-4">
                <h2 className={listTitle}>On a schedule</h2>
                {scheduled.map(({ due, task }) => (
                  <ScheduledRow key={task.id} due={due} task={task} selected={task === shownScheduled?.task} />
                ))}
              </section>
            )}

            <section>
              <div className="flex items-center gap-2 pr-2.5">
                <h2 className={cn(listTitle, "flex-1")}>Up next</h2>
                {order && (
                  <label className="flex items-center gap-2 text-[12px] text-fg-subtle">
                    Order
                    <select value={order} onChange={(e) => void setOrder(e.target.value as DueOrder)} className="h-7 rounded-md border border-border bg-bg px-1.5 text-[12px] text-fg-muted">
                      {orders.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {order && (
                <p className="max-w-[70ch] px-2.5 pb-2 text-[12px] leading-[18px] text-fg-subtle">
                  {orders.find(([value]) => value === order)![2]}
                  {order !== "manual" && " Drag a routine to put them in your own order."}
                </p>
              )}
              {pausedUntil && queue.length > 0 && <p className="px-2.5 pb-2 text-[12px] leading-[18px] text-fg-muted">The next one can start {dayAndTime(pausedUntil)}, as you set in Settings.</p>}
              {!due ? (
                <p className="p-2.5 text-[13px] text-fg-subtle">Reading the queue…</p>
              ) : "error" in due ? (
                <p role="alert" className="p-2.5 text-[13px] break-words text-del">
                  {due.error}
                </p>
              ) : queue.length ? (
                <ol ref={list} aria-label="Routines with an agent prompt">
                  {queue.map(({ due: one, index, task }, i) => {
                    const waiting = index >= slots;
                    return (
                      <li key={task.id} className="relative">
                        {waiting && (i === 0 || queue[i - 1].index < slots) && (
                          <div className="mx-2.5 my-2 flex items-center gap-2.5 text-[12px] text-fg-subtle">
                            {toReview.length ? "Waiting until you review" : "Waiting for open runs"}
                            <span className="h-px flex-1 bg-border" />
                          </div>
                        )}
                        <DueRow
                          due={one}
                          task={task}
                          place={index + 1}
                          waiting={waiting}
                          selected={task === shownTask?.task}
                          at={(x, y) => placeAt(i, x, y)}
                          show={setDropAt}
                          drop={(to) => move(task.id, to)}
                          dropBefore={dropAt === i}
                          dropAfter={dropAt === queue.length && i === queue.length - 1}
                        />
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="p-2.5 text-[13px] text-fg-subtle">The queue is empty. A routine is in it while it has an agent prompt, no schedule and no open run.</p>
              )}
            </section>

            {disabled.length > 0 && (
              <section className="mt-4">
                <h2 className={listTitle}>Disabled</h2>
                {disabled.map((task) => (
                  <div key={task.id} className={row}>
                    <span className="grid h-[18px] w-6 shrink-0 place-items-center">
                      <PowerOff className="size-3.5 text-fg-faint" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="mb-0.5 block text-[13px] leading-[18px] break-words text-fg-muted">{task.title}</span>
                      <TaskPlace task={task} />
                    </span>
                    <Button variant="outline" aria-label={`Enable “${task.title}”`} onClick={() => void disable(task.id, false)}>
                      <Power className="size-3.5" /> Enable
                    </Button>
                  </div>
                ))}
              </section>
            )}

            <div className="mt-4 max-w-[70ch] px-2.5 text-[12px] leading-[18px] text-fg-subtle">
              {withoutPrompt > 0 && (
                <p className="mb-1.5">
                  {plural(withoutPrompt, "routine")} without an agent prompt never {withoutPrompt === 1 ? "runs" : "run"}.
                </p>
              )}
              <p>
                Agents ask with <code className="font-mono text-fg-muted">roshi routine next{workspace !== "1" && ` --workspace ${workspace}`} --model &lt;model&gt;</code> and hand in with <code className="font-mono text-fg-muted">roshi routine done &lt;run&gt;</code>.{" "}
                <code className="font-mono text-fg-muted">roshi help</code> says more.
              </p>
            </div>
          </div>
        </div>

        <section aria-label="Details" className="flex min-w-0 flex-1 flex-col">
          {shownRun && (
            <RunDetail
              key={shownRun.run.id}
              {...shownRun}
              footer={toReview.includes(shownRun) ? <Review run={shownRun.run} /> : undefined}
              wide={wide}
              tools={
                report && (
                  <IconButton label={wide ? "Show the queue" : "Full width"} shortcut="F" className="-mt-1 size-7 shrink-0" onClick={() => set({ reading: !wide })}>
                    {wide ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                  </IconButton>
                )
              }
            />
          )}
          {shownScheduled && <TaskDetail key={shownScheduled.task.id} {...shownScheduled} why={scheduledWhy(shownScheduled.due)} />}
          {shownTask && <TaskDetail key={shownTask.task.id} {...shownTask} why={queuedWhy(shownTask.index, slots)} doNext={shownTask.index === 0 ? undefined : () => void arrange([shownTask.task.id, ...all.map((t) => t.taskId).filter((id) => id !== shownTask.task.id)])} />}
        </section>
        <SaveError />
      </div>
    </>
  );
}

/** Runs a task now, wherever it is in line. Roshi can't start an agent, so it copies what to tell one. */
function RunButton({ task, ...props }: { task: Task } & ComponentProps<typeof Button>) {
  const workspace = useStore((s) => s.workspaces.find((w) => w.id === s.workspace));
  const set = useStore((s) => s.set);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 4000);
    return () => clearTimeout(timer);
  }, [copied]);
  if (!workspace) return null;
  const copy = () =>
    navigator.clipboard.writeText(runPrompt(workspace, task)).then(
      () => setCopied(true),
      (e) => set({ saveError: `The prompt wasn't copied: ${e}` }),
    );
  return (
    <Tooltip label="Copies a prompt that runs this routine now. Paste it into a Claude Code session on this Mac.">
      <Button aria-label={`Run “${task.title}”`} onClick={() => void copy()} {...props}>
        {copied ? <Check className="size-3.5" /> : <Play className="size-3.5" />}
        <span aria-live="polite">{copied ? "Copied" : "Run"}</span>
      </Button>
    </Tooltip>
  );
}

/** How many runs are open of how many may be, and the way to change that. */
function OpenRuns() {
  const settings = useStore((s) => s.settings);
  const open = useStore((s) => (s.due && !("error" in s.due) ? s.due.open : null));
  const set = useStore((s) => s.set);
  if (open === null) return null;
  return (
    <Tooltip label={`A run is open while it's in progress and until you've reviewed it. At the limit, agents get nothing from the queue. Routines on a schedule don't count. Runs expire after ${expiryText(settings.runExpiryMinutes)}.`}>
      <Button className="text-fg-subtle" onClick={() => set({ settingsOf: "general" })}>
        {settings.runLimit <= 12 && (
          <span aria-hidden className="flex gap-[3px]">
            {Array.from({ length: settings.runLimit }, (_, i) => (
              <span key={i} className={cn("h-2 w-3 rounded-[2px]", i < open ? "bg-accent" : "border border-border-strong")} />
            ))}
          </span>
        )}
        <span className="tabular">
          {open} of {settings.runLimit} runs open
        </span>
      </Button>
    </Tooltip>
  );
}

function RunRow({ run, task, selected, children }: { run: Run; task: Task; selected: boolean; children: ReactNode }) {
  const set = useStore((s) => s.set);
  return (
    <button type="button" data-row aria-current={selected} onClick={() => set({ dueAt: { runId: run.id } })} className={cn(row, rowLook(selected))}>
      <span className="grid h-[18px] w-6 shrink-0 place-items-center">
        <RunIcon run={run} className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="mb-0.5 block text-[13px] leading-[18px] font-medium break-words text-fg">{task.title}</span>
        <TaskPlace task={task} />
      </span>
      <span className="shrink-0 text-right text-[12px] leading-[18px] text-fg-subtle">{children}</span>
    </button>
  );
}

/** A task with times of its own: when it's due, or that it is. */
function ScheduledRow({ due, task, selected }: { due: ScheduledTask; task: Task; selected: boolean }) {
  const set = useStore((s) => s.set);
  return (
    <div className="relative">
      <button type="button" data-row aria-current={selected} onClick={() => set({ dueAt: { taskId: task.id } })} className={cn(row, "pr-24", rowLook(selected))}>
        <span className="grid h-[18px] w-6 shrink-0 place-items-center">
          <CalendarClock className={cn("size-4", due.due ? "text-accent" : "text-fg-subtle")} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="mb-0.5 block text-[13px] leading-[18px] font-medium break-words text-fg">{task.title}</span>
          <TaskPlace task={task} />
          <span className="tabular mt-0.5 block text-[12px] leading-[18px] text-fg-subtle">
            {due.due ? <span className="text-accent">Due since {dayAndTime(due.at)}</span> : `Next ${dayAndTime(due.at)}`}
            {` · ${due.lastRunAt === null ? "Never run" : `Ran ${ago(due.lastRunAt)}`}`}
          </span>
        </span>
      </button>
      <RunButton task={task} variant="outline" className="absolute top-1.5 right-2 bg-bg" />
    </div>
  );
}

function DueRow({
  due,
  task,
  place,
  waiting,
  selected,
  at,
  show,
  drop,
  dropBefore,
  dropAfter,
}: {
  due: DueTask;
  task: Task;
  place: number;
  /** Past as many as more runs may be open. */
  waiting: boolean;
  selected: boolean;
  at: (x: number, y: number) => number | null;
  show: (to: number | null) => void;
  drop: (to: number) => void;
  dropBefore: boolean;
  dropAfter: boolean;
}) {
  const set = useStore((s) => s.set);
  const { ghost, handlers, endsDrag } = useDrag<number>({ at, show: (to) => show(to), drop });
  const text = (
    <>
      <span className={cn("tabular grid h-[18px] w-6 shrink-0 place-items-center text-[12px]", waiting ? "text-fg-subtle" : "font-semibold text-accent")}>
        <span className="group-hover/due:hidden">{place}</span>
        <GripVertical className="hidden size-3.5 text-fg-subtle group-hover/due:block" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("mb-0.5 block text-[13px] leading-[18px] break-words", waiting ? "text-fg-muted" : "font-medium text-fg")}>{task.title}</span>
        <TaskPlace task={task} />
        <span className="tabular mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-[18px] text-fg-subtle">
          {due.explores && (
            <span className="flex items-center gap-1 rounded-full bg-accent-soft px-1.5 text-accent">
              <Compass className="size-3" /> Explores
            </span>
          )}
          <span>
            {due.lastRunAt === null ? "Never run" : `Ran ${ago(due.lastRunAt)}`}
            {due.reports > 0 && ` · ${record(due)}`}
          </span>
        </span>
      </span>
    </>
  );
  return (
    <div className="relative">
      {dropBefore && <span aria-hidden className="absolute -top-0.5 right-2 left-2 h-0.5 rounded-full bg-accent" />}
      <button
        type="button"
        data-row
        aria-current={selected}
        aria-roledescription="draggable"
        {...handlers}
        onClick={(e) => endsDrag(e) || set({ dueAt: { taskId: task.id } })}
        className={cn(row, "group/due pr-24", rowLook(selected), ghost && "opacity-40")}
      >
        {text}
      </button>
      {/* Beside the row and not in it, as that's a button too. */}
      <RunButton task={task} variant="outline" className="absolute top-1.5 right-2 bg-bg" />
      {dropAfter && <span aria-hidden className="absolute right-2 -bottom-0.5 left-2 h-0.5 rounded-full bg-accent" />}
      {ghost && (
        <Ghost style={ghost} className={cn(row, "border bg-bg")}>
          {text}
        </Ghost>
      )}
    </div>
  );
}

const foot = "flex items-center gap-2 border-t border-border-subtle px-5 py-3";

/** Marks a run as reviewed, and says what that makes room for. */
function Review({ run }: { run: Run }) {
  const set = useStore((s) => s.set);
  const setReviewed = useStore((s) => s.setRunReviewed);
  const limit = useStore((s) => s.settings.runLimit);
  const next = useStore((s) => {
    if (!s.due || "error" in s.due || s.due.open > limit) return undefined;
    // Those of a task with a schedule don't take up room.
    if (s.tasks.find((t) => t.id === run.taskId)?.schedule) return undefined;
    const id = s.due.tasks[s.due.slots]?.taskId;
    return s.tasks.find((t) => t.id === id)?.title;
  });
  return (
    <div className={foot}>
      <p className="min-w-0 flex-1 text-[12px] leading-[18px] text-fg-subtle">{next && `This lets agents take “${next}”.`}</p>
      <Button
        variant="primary"
        onClick={() => {
          // On to the next one.
          set({ dueAt: null });
          void setReviewed(run.id, true);
        }}
      >
        Mark as reviewed
      </Button>
    </div>
  );
}

const queuedWhy = (index: number, slots: number) =>
  index >= slots
    ? `Number ${index + 1} in line. It waits until fewer runs are open.`
    : `${index === 0 ? "The next agent that asks gets this routine." : `An agent gets it after ${plural(index, "other")}.`}`;

const scheduledWhy = ({ due, at }: ScheduledTask) => (due ? `Due since ${dayAndTime(at)}. It starts when an agent next asks.` : `It's due next ${dayAndTime(at)}.`);

/** A task that waits for an agent: why it's where it is, what the agent is told, and how it went before. `doNext` is for one that isn't next in the queue. */
function TaskDetail({ due, task, why, doNext }: { due: DueTask; task: Task; why: string; doNext?: () => void }) {
  const set = useStore((s) => s.set);
  const focusSpace = useStore((s) => s.focusSpace);
  const showBoard = useStore((s) => s.showBoard);
  const disable = useStore((s) => s.setTaskDisabled);
  const allRuns = useStore((s) => s.runs);
  const runs = allRuns.filter((r) => r.taskId === task.id);
  // As the next agent gets it: what the run handed in last left, of those that left any.
  const memory = runs.filter((r) => r.memory).sort((a, b) => b.completedAt! - a.completedAt!)[0]?.memory;
  const title = "text-[13px] font-semibold text-fg";
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-7">
        <h2 className="selectable mb-1.5 text-[16px] leading-[22px] font-semibold break-words text-fg">{task.title}</h2>
        <TaskPlace task={task} />
        <div className="mt-4 flex items-center justify-between">
          <h3 className={title}>{task.schedule ? scheduleText(task.schedule) : "In the queue"}</h3>
          <Button className="text-fg-subtle" onClick={() => set({ scheduleOf: task.id })}>
            <CalendarClock className="size-3.5" /> {task.schedule ? "Change" : "Set a schedule"}
          </Button>
        </div>
        <p className="max-w-[62ch] text-[13px] leading-5 text-fg-muted">
          {why}
          {due.explores && " It's on top to try what hasn't run in the longest time."}
        </p>
        {due.reports > 0 && <p className="tabular mt-1 text-[13px] leading-5 text-fg-muted">So far: {record(due)}.</p>}
        {task.notes && <Markdown text={task.notes} className="selectable mt-3 max-w-[70ch] text-[13px] leading-5 text-fg-muted" />}
        <div className="mt-5 mb-1.5 flex items-center justify-between">
          <h3 className={title}>Agent prompt</h3>
          <Button className="text-fg-subtle" onClick={() => set({ promptOf: task.id })}>
            <Bot className="size-3.5" /> Edit
          </Button>
        </div>
        <div className="selectable max-h-80 overflow-y-auto rounded-lg bg-bg-raised px-4 py-3 font-mono text-[12px] leading-5 break-words whitespace-pre-wrap text-fg-muted">{task.agentPrompt}</div>
        {memory && (
          <>
            <h3 className={cn(title, "mt-6 mb-0.5")}>Memory</h3>
            <p className="mb-1.5 text-[12px] text-fg-subtle">What earlier runs left for the next one.</p>
            <Markdown links text={memory} className="selectable max-h-80 overflow-y-auto rounded-lg bg-bg-raised px-4 py-3 text-[13px] leading-5 text-fg-muted" />
          </>
        )}
        <h3 className={cn(title, "mt-6 mb-1")}>Runs</h3>
        {runs.length === 0 && <p className="text-[13px] text-fg-subtle">No agent has run this routine yet.</p>}
        {runs.map((run) => (
          <button key={run.id} type="button" onClick={() => set({ history: { taskId: task.id, runId: run.id } })} className="-mx-2 flex w-[calc(100%+16px)] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-bg-hover">
            <RunIcon run={run} />
            <span className="min-w-0 flex-1 truncate text-fg-muted">{run.completedAt === null ? "Expired before it was handed in" : <Markdown text={firstLine(run.result)} className="truncate [&_*]:inline" />}</span>
            <UsefulMark run={run} />
            <span className="shrink-0 text-[12px] text-fg-subtle">{ago(run.startedAt)}</span>
          </button>
        ))}
      </div>
      <div className={cn(foot, "justify-end")}>
        <Button
          onClick={() => {
            focusSpace(task.spaceId);
            showBoard();
          }}
        >
          <Scan className="size-3.5" /> Show on board
        </Button>
        <Tooltip label="Agents don't get it until you enable it again. It keeps everything it has.">
          <Button onClick={() => void disable(task.id, true)}>
            <PowerOff className="size-3.5" /> Disable
          </Button>
        </Tooltip>
        {doNext && (
          <Button variant="outline" onClick={doNext}>
            Do this next
          </Button>
        )}
        <RunButton task={task} variant="primary" />
      </div>
    </>
  );
}
