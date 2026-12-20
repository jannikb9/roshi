import { Compass, GripVertical, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn, plural, runState, timeAgo } from "../lib/utils";
import { useStore } from "../store";
import type { DueOrder, DueTask, Task } from "../types";
import { SaveError, Sheet } from "./Dialogs";
import { expiryText, RunIcon } from "./RunHistory";
import { Ghost, useDrag } from "./useDrag";
import { IconButton } from "./ui";

const orders: [DueOrder, string, string][] = [
  [
    "smart",
    "Smart",
    "Tasks whose runs led to action items lately come first, and the longer a task has waited, the higher it gets. Every fifth task explores the one that hasn't run in the longest time.",
  ],
  ["manual", "Manual", "In your own order. A task goes to the end when it runs."],
  ["most-action-items", "Most action items", "Tasks whose runs led to the most action items first. The top one runs again as soon as it's done."],
  ["least-run", "Least often run", "Tasks that ran least often first."],
  ["most-run", "Most often run", "Tasks that ran most often first. The top one runs again as soon as it's done."],
];

/** What agents get when they ask for the next task: the one on top. */
export function DueTasks() {
  const open = useStore((s) => s.dueOpen);
  return open && <List />;
}

function List() {
  const set = useStore((s) => s.set);
  const due = useStore((s) => s.due);
  const load = useStore((s) => s.loadDue);
  const setOrder = useStore((s) => s.setDueOrder);
  const arrange = useStore((s) => s.arrangeDue);
  const settings = useStore((s) => s.settings);
  const tasks = useStore((s) => s.tasks);
  const runs = useStore((s) => s.runs);
  const actionItems = useStore((s) => s.actionItems);
  const list = useRef<HTMLOListElement>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  useEffect(() => void load(), [load, tasks, runs, actionItems]);
  // Smart order changes as tasks wait.
  useEffect(() => {
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const close = () => set({ dueOpen: false });
  const running = runs.filter((r) => runState(r, settings.runExpiryMinutes) === "running");
  const toReview = runs.filter((r) => runState(r, settings.runExpiryMinutes) === "review");
  const withoutPrompt = tasks.filter((t) => !t.agentPrompt).length;
  const order = due && !("error" in due) ? due.order : null;

  /** Where in the list a drop at this point puts a task: before the row it's in the upper half of. */
  const at = (from: number, x: number, y: number) => {
    const box = list.current?.getBoundingClientRect();
    if (!box || x < box.left || x > box.right || y < box.top - 24 || y > box.bottom + 24) return null;
    const rows = [...list.current!.querySelectorAll("[data-due]")].map((row) => row.getBoundingClientRect());
    const before = rows.findIndex((row) => y < row.top + row.height / 2);
    const to = before < 0 ? rows.length : before;
    return to === from || to === from + 1 ? null : to;
  };
  const move = (from: number, to: number) => {
    if (!due || "error" in due) return;
    const ids = due.tasks.map((t) => t.taskId);
    const [moved] = ids.splice(from, 1);
    ids.splice(to > from ? to - 1 : to, 0, moved);
    void arrange(ids);
  };

  return (
    <Sheet open onClose={close} title="Due tasks" className="flex h-[85vh] w-[min(820px,calc(100vw-48px))] flex-col">
      <p className="mt-0.5 text-[12px] text-fg-subtle">The next agent that asks gets the one on top.</p>
      <div role="radiogroup" aria-label="Order" className="mt-3 -ml-2 flex flex-wrap">
        {orders.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={value === order}
            onClick={() => void setOrder(value)}
            className={cn("h-7 rounded-md px-2 text-[12px]", value === order ? "bg-bg-active font-medium text-fg" : "text-fg-subtle hover:bg-bg-hover hover:text-fg")}
          >
            {label}
          </button>
        ))}
      </div>
      {order && (
        <p className="mt-1.5 max-w-[70ch] text-[12px] leading-[18px] text-fg-subtle">
          {orders.find(([value]) => value === order)![2]}
          {order !== "manual" && " Drag a task to put them in your own order."}
        </p>
      )}
      <p className="mt-1.5 max-w-[70ch] text-[12px] leading-[18px] text-fg-subtle">
        At most {plural(settings.runLimit, "run")} may be open, which they are while in progress and until you've reviewed them. A task with an open run isn't due. Runs expire after {expiryText(settings.runExpiryMinutes)}.{" "}
        <button type="button" onClick={() => set({ dueOpen: false, settingsOf: "general" })} className="text-fg-muted underline decoration-fg-faint underline-offset-2 hover:text-fg">
          Change in Settings
        </button>
      </p>

      <div className="mt-3 -mx-5 -mb-5 min-h-0 flex-1 overflow-y-auto border-t border-border-subtle px-3 py-2">
        {!due ? (
          <p className="p-2 text-[13px] text-fg-subtle">Reading what's due…</p>
        ) : "error" in due ? (
          <p role="alert" className="p-2 text-[13px] break-words text-del">
            {due.error}
          </p>
        ) : due.tasks.length ? (
          <>
            {due.slots === 0 && (
              <p className="p-2 text-[13px] text-fg-subtle">
                Nothing is due: {due.open} of {settings.runLimit} runs are open. Review some, and agents go on with what waits.
              </p>
            )}
            <ol ref={list} aria-label="Tasks with an agent prompt" className="relative">
              {due.tasks.map((one, i) => (
                <Row
                  key={one.taskId}
                  due={one}
                  index={i}
                  waiting={i >= due.slots}
                  waitingFirst={i === due.slots && i > 0}
                  task={tasks.find((t) => t.id === one.taskId)}
                  at={(x, y) => at(i, x, y)}
                  show={setDropAt}
                  drop={(to) => move(i, to)}
                  dropBefore={dropAt === i}
                  dropAfter={dropAt === due.tasks.length && i === due.tasks.length - 1}
                />
              ))}
            </ol>
          </>
        ) : (
          <p className="p-2 text-[13px] text-fg-subtle">Nothing is due. A task is due while it has an agent prompt and no open run.</p>
        )}

        {toReview.length > 0 && (
          <section className="mt-4">
            <h3 className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-fg-faint uppercase select-none">To review</h3>
            {toReview.map((run) => (
              <button
                key={run.id}
                type="button"
                onClick={() => set({ dueOpen: false, history: { taskId: null, runId: run.id } })}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-bg-hover"
              >
                <RunIcon run={run} />
                <span className="min-w-0 flex-1 truncate text-fg-muted">{tasks.find((t) => t.id === run.taskId)?.title}</span>
                <span className="shrink-0 text-[11.5px] text-fg-subtle">done {run.completedAt && timeAgo(run.completedAt) === "now" ? "just now" : `${timeAgo(run.completedAt!)} ago`}</span>
              </button>
            ))}
          </section>
        )}

        {running.length > 0 && (
          <section className="mt-4">
            <h3 className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-fg-faint uppercase select-none">Running</h3>
            {running.map((run) => (
              <div key={run.id} className="flex items-center gap-2.5 px-2 py-1.5 text-[13px]">
                <RunIcon run={run} />
                <span className="min-w-0 flex-1 truncate text-fg-muted">{tasks.find((t) => t.id === run.taskId)?.title}</span>
                <span className="shrink-0 text-[11.5px] text-fg-subtle">
                  {run.model} · started {timeAgo(run.startedAt) === "now" ? "just now" : `${timeAgo(run.startedAt)} ago`}
                </span>
              </div>
            ))}
          </section>
        )}

        <div className="mt-4 border-t border-border-subtle px-2 pt-3 pb-2 text-[12px] leading-[18px] text-fg-subtle">
          {withoutPrompt > 0 && <p className="mb-1.5">{plural(withoutPrompt, "task")} without an agent prompt {withoutPrompt === 1 ? "is" : "are"} never due.</p>}
          <p>
            Agents ask with <code className="font-mono text-fg-muted">roshi task next --model &lt;model&gt;</code> and hand in with{" "}
            <code className="font-mono text-fg-muted">roshi task done &lt;run&gt;</code>. <code className="font-mono text-fg-muted">roshi help</code> says more.
          </p>
        </div>
      </div>
      <SaveError />
      {/* Last, so that the dialog opens with the order in focus. */}
      <IconButton label="Close" shortcut="Esc" className="absolute top-4 right-4" onClick={close}>
        <X className="size-4" />
      </IconButton>
    </Sheet>
  );
}

const row = "flex items-start gap-2 rounded-lg py-2 pr-2.5 pl-1";

function Row({
  due,
  index,
  waiting,
  waitingFirst,
  task,
  at,
  show,
  drop,
  dropBefore,
  dropAfter,
}: {
  due: DueTask;
  index: number;
  /** Past as many as more runs may be open. */
  waiting: boolean;
  waitingFirst: boolean;
  task: Task | undefined;
  at: (x: number, y: number) => number | null;
  show: (to: number | null) => void;
  drop: (to: number) => void;
  dropBefore: boolean;
  dropAfter: boolean;
}) {
  const spaces = useStore((s) => s.spaces);
  const areas = useStore((s) => s.areas);
  const { ghost, handlers } = useDrag<number>({ at, show: (to) => show(to), drop });
  if (!task) return null;
  const where = [spaces.find((s) => s.id === task.spaceId)?.name, areas.find((a) => a.id === task.areaId)?.name].filter(Boolean).join(" · ");
  const ran = due.lastRunAt === null ? "Never run" : `${plural(due.runs, "run")}, the last ${timeAgo(due.lastRunAt) === "now" ? "just now" : `${timeAgo(due.lastRunAt)} ago`}`;
  const text = (
    <>
      <span className="tabular mt-px w-5 shrink-0 text-right text-[12px] text-fg-faint">{index + 1}</span>
      <GripVertical className="mt-0.5 size-3.5 shrink-0 text-fg-faint" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-[18px] break-words text-fg-muted">{task.title}</span>
        <span className="mt-0.5 block truncate text-[11.5px] text-fg-subtle">{where}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-[11.5px] text-fg-subtle">
        <span className="flex items-center gap-2">
          {due.explores && (
            <span title="Every fifth task explores the one that hasn't run in the longest time" className="flex items-center gap-1 rounded-full bg-accent/15 px-1.5 text-accent">
              <Compass className="size-3" /> Explores
            </span>
          )}
          {ran}
        </span>
        {due.actionItems > 0 && <span>{plural(due.actionItems, "action item")}</span>}
      </span>
    </>
  );
  return (
    <li data-due className="relative">
      {waitingFirst && <div className="mx-2 mt-2 mb-1 border-t border-border-subtle pt-2 text-[11px] font-semibold tracking-wide text-fg-faint uppercase select-none">Waiting for open runs</div>}
      {dropBefore && <span aria-hidden className="absolute -top-px right-2 left-2 h-0.5 rounded-full bg-accent" />}
      <div {...handlers} aria-roledescription="draggable" className={cn(row, "cursor-grab hover:bg-bg-hover", index === 0 && !waiting && "bg-bg-active/60", waiting && "opacity-55", ghost && "opacity-40")}>
        {text}
      </div>
      {dropAfter && <span aria-hidden className="absolute right-2 -bottom-px left-2 h-0.5 rounded-full bg-accent" />}
      {ghost && (
        <Ghost style={ghost} className={cn(row, "rounded-lg border bg-bg")}>
          {text}
        </Ghost>
      )}
    </li>
  );
}
