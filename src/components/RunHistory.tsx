import { Check, CircleCheck, CircleDot, FileCode, LoaderCircle, Plus, ThumbsUp, TimerOff, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { cn, duration, plural, runState, timeAgo, type RunState } from "../lib/utils";
import { useStore } from "../store";
import type { Run, Suggestion, Task } from "../types";
import { SaveError, Sheet } from "./Dialogs";
import { Markdown } from "./Markdown";
import { PriorityIcon } from "./Priority";
import { Button, IconButton } from "./ui";

/** Every time an agent did a task, the latest first, and what came out of it: of all tasks, or of one. */
export function RunHistory() {
  const scope = useStore((s) => s.history);
  return scope && <History {...scope} />;
}

function History({ taskId, runId }: { taskId: string | null; runId?: string }) {
  const set = useStore((s) => s.set);
  const runs = useStore((s) => s.runs);
  const tasks = useStore((s) => s.tasks);
  // Unless it opened at one, the latest, and still that one if another starts meanwhile.
  const [selected, setSelected] = useState(() => runId ?? runs.find((r) => !taskId || r.taskId === taskId)?.id);
  const listed = runs.flatMap((run) => {
    const task = tasks.find((t) => t.id === run.taskId);
    return task && (!taskId || task.id === taskId) ? [{ run, task }] : [];
  });
  const shown = listed.find(({ run }) => run.id === selected) ?? listed[0];
  const close = () => set({ history: null });

  return (
    <Sheet open onClose={close} title="Run history" className="flex h-[85vh] w-[min(1200px,calc(100vw-48px))] flex-col">
      {taskId && (
        <div className="mt-0.5 flex h-6 items-center gap-1 text-[12px] text-fg-subtle">
          <span className="truncate">{tasks.find((t) => t.id === taskId)?.title}</span>
          <Button className="h-6" onClick={() => set({ history: { taskId: null } })}>
            Show all routines
          </Button>
        </div>
      )}
      {shown ? (
        <div className="mt-3 -mx-5 -mb-5 flex min-h-0 flex-1 border-t border-border-subtle">
          <div className="w-72 shrink-0 overflow-y-auto border-r border-border-subtle p-2">
            {listed.map(({ run, task }) => (
              <RunRow key={run.id} run={run} task={task} selected={run === shown.run} onClick={() => setSelected(run.id)} />
            ))}
          </div>
          <RunDetail key={shown.run.id} {...shown} />
        </div>
      ) : (
        <p className="m-auto text-[13px] text-fg-subtle">{taskId ? "This routine hasn't been run yet." : "No routine has been run yet."}</p>
      )}
      <SaveError />
      {/* Last, so that the dialog opens with the runs in focus. */}
      <IconButton label="Close" shortcut="Esc" className="absolute top-4 right-4" onClick={close}>
        <X className="size-4" />
      </IconButton>
    </Sheet>
  );
}

/** Where a run is, as of the expiry you set. */
export function useRunState(run: Run): RunState {
  return runState(run, useStore((s) => s.settings.runExpiryMinutes));
}

export const stateLabel: Record<RunState, string> = { running: "In Progress", expired: "Expired", review: "To review", reviewed: "Completed" };

export function RunIcon({ run, className = "size-3.5" }: { run: Run; className?: string }) {
  const state = useRunState(run);
  if (state === "running") return <LoaderCircle className={cn("shrink-0 animate-spin text-accent", className)} />;
  if (state === "expired") return <TimerOff className={cn("shrink-0 text-fg-faint", className)} />;
  if (state === "review") return <CircleDot className={cn("shrink-0 text-accent", className)} />;
  return <CircleCheck className={cn("shrink-0 text-add", className)} />;
}

/** That you marked what came out of a run as useful, in a list of runs. */
export function UsefulMark({ run }: { run: Run }) {
  return run.useful && <ThumbsUp role="img" aria-label="Useful" className="size-3 shrink-0 text-accent" />;
}

/** "4 hours", or "90 minutes" when it isn't whole hours. */
export const expiryText = (minutes: number) => (minutes % 60 ? plural(minutes, "minute") : plural(minutes / 60, "hour"));

function RunRow({ run, task, selected, onClick }: { run: Run; task: Task; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={selected}
      onClick={onClick}
      className={cn("mb-px flex w-full gap-2 rounded-lg p-2 text-left", selected ? "bg-bg-active ring-1 ring-border ring-inset" : "hover:bg-bg-hover")}
    >
      <RunIcon run={run} className="mt-0.5 size-3.5" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[13px] leading-[18px] text-fg-muted">{task.title}</span>
        <span className="mt-1 flex gap-2 text-[11.5px] text-fg-subtle">
          <span className="min-w-0 truncate">{run.model}</span>
          <span className="tabular ml-auto flex shrink-0 items-center gap-1.5">
            <UsefulMark run={run} />
            {timeAgo(run.startedAt)}
          </span>
        </span>
      </span>
    </button>
  );
}

/** A run in full. Its result and each of its artifacts are tabs, so that a website gets all the room there is. A `footer` takes the place of the button that marks it as reviewed. `wide` is for when it has the whole width, and `tools` go after its buttons. */
export function RunDetail({ run, task, footer, wide, tools }: { run: Run; task: Task; footer?: ReactNode; wide?: boolean; tools?: ReactNode }) {
  // Lines that go on across the whole window are hard to read, so text stops before that. Pages don't.
  const column = cn("transition-[max-width] duration-300 ease-out motion-reduce:transition-none", wide ? "max-w-[110ch]" : "max-w-[70ch]");
  const [artifact, setArtifact] = useState<string | null>(null);
  const state = useRunState(run);
  const expiry = useStore((s) => s.settings.runExpiryMinutes);
  const setReviewed = useStore((s) => s.setRunReviewed);
  const setUseful = useStore((s) => s.setRunUseful);
  const tab = "flex h-8 shrink-0 items-center gap-1.5 border-b-2 border-transparent text-[12px] text-fg-subtle hover:text-fg aria-selected:border-tab aria-selected:font-medium aria-selected:text-fg";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="border-b border-border-subtle px-5 pt-4">
        <div className="flex items-start gap-3">
          <h2 className="selectable min-w-0 flex-1 text-[15px] leading-5 font-semibold text-fg">{task.title}</h2>
          {run.completedAt !== null && (
            <Button variant="outline" aria-pressed={run.useful} className="-mt-1 aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent" onClick={() => void setUseful(run.id, !run.useful)}>
              <ThumbsUp className="size-3.5" /> Useful
            </Button>
          )}
          {state === "review" && !footer && (
            <Button variant="outline" className="-mt-1 shrink-0" onClick={() => void setReviewed(run.id, true)}>
              <CircleCheck className="size-3.5 text-add" /> Mark as reviewed
            </Button>
          )}
          {state === "reviewed" && (
            <Button className="-mt-1 shrink-0" onClick={() => void setReviewed(run.id, false)}>
              Not reviewed yet
            </Button>
          )}
          {tools}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-fg-subtle">
          <RunIcon run={run} />
          <span className="font-medium text-fg-muted">{stateLabel[state]}</span>
          <span className="text-fg-faint">·</span>
          <span className="selectable">{run.model}</span>
          <span className="text-fg-faint">·</span>
          <span>{new Date(run.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
          {run.completedAt !== null && (
            <>
              <span className="text-fg-faint">·</span>
              <span>took {duration(run.completedAt - run.startedAt)}</span>
            </>
          )}
        </div>
        <div role="tablist" className="mt-2 -mb-px flex gap-4 overflow-x-auto">
          <button type="button" role="tab" aria-selected={!artifact} onClick={() => setArtifact(null)} className={tab}>
            Result
          </button>
          {run.artifacts.map((name) => (
            <button key={name} type="button" role="tab" aria-selected={name === artifact} onClick={() => setArtifact(name)} className={tab}>
              <FileCode className="size-3.5" />
              {name}
            </button>
          ))}
        </div>
      </div>
      {artifact ? (
        // An agent wrote it: it can run its scripts, but as a page of no origin, which can't reach the app.
        <iframe key={artifact} title={artifact} src={api.artifactUrl(run.id, artifact)} sandbox="allow-scripts" className={cn("min-h-0 w-full flex-1 bg-white", !footer && "rounded-br-xl")} />
      ) : (
        <div className="selectable min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[13px] leading-5 text-fg-muted">
          {state === "expired" ? (
            <span className="text-fg-subtle">It wasn't handed in within {expiryText(expiry)}, so it expired and its routine is back in the queue. The agent can still hand it in.</span>
          ) : run.completedAt === null ? (
            <span className="text-fg-subtle">The result is here once the run is completed.</span>
          ) : (
            <Markdown text={run.result} className={column} />
          )}
          {run.suggestions.length > 0 && (
            <section className={cn("mt-6", column)}>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-fg-faint uppercase select-none">Suggested tasks</h3>
              {run.suggestions.map((suggestion) => (
                <SuggestionRow key={suggestion.id} suggestion={suggestion} />
              ))}
            </section>
          )}
          {run.memory && (
            <section className={cn("mt-6", column)}>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-fg-faint uppercase select-none">Memory for the next run</h3>
              <Markdown text={run.memory} className="rounded-lg border border-border-subtle bg-bg px-3 py-2.5 text-[12px] leading-[18px]" />
            </section>
          )}
        </div>
      )}
      {footer}
    </div>
  );
}

/** What an agent suggests to do, and the way to make it an action item. */
function SuggestionRow({ suggestion }: { suggestion: Suggestion }) {
  const item = useStore((s) => s.actionItems.find((a) => a.suggestionId === suggestion.id));
  const add = useStore((s) => s.addSuggestion);
  const show = useStore((s) => s.showActions);
  const [busy, setBusy] = useState(false);
  const onAdd = async () => {
    setBusy(true);
    await add(suggestion);
    setBusy(false);
  };
  return (
    <div className="mb-2 flex items-start gap-2.5 rounded-lg border border-border-subtle bg-bg px-3 py-2.5">
      <PriorityIcon priority={suggestion.priority} className="mt-[3px]" />
      <div className="min-w-0 flex-1">
        <div className="font-medium break-words text-fg">{suggestion.title}</div>
        {suggestion.description && <Markdown text={suggestion.description} className="mt-1 text-[12px] leading-[18px] text-fg-subtle" />}
      </div>
      {item ? (
        <Button onClick={() => show(item.id)}>
          <Check className="size-3.5 text-add" /> Added
        </Button>
      ) : (
        <Button variant="outline" disabled={busy} onClick={() => void onAdd()}>
          <Plus className="size-3.5" /> Add task
        </Button>
      )}
    </div>
  );
}
