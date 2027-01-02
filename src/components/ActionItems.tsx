import { Bot, Check, ChevronRight, Circle, CircleCheck, Contrast, Copy, Link, Plus, X, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { delegatePrompt } from "../lib/agent";
import { api } from "../lib/api";
import { cn, runState, timeAgo } from "../lib/utils";
import { linearIn, focusedSpace, sourceOf, useStore } from "../store";
import type { ActionItem, Progress, Run, Suggestion, Task } from "../types";
import { SaveError } from "./Dialogs";
import { Editable } from "./Editable";
import { KeychainNotice } from "./KeychainNotice";
import { Labels } from "./Labels";
import { DeleteItem } from "./LookMenu";
import { Markdown } from "./Markdown";
import { byPriority, priorities, PrioritySelect, PriorityIcon, PriorityTag } from "./Priority";
import { PromptButton } from "./PromptButton";
import { RunIcon } from "./RunHistory";
import { Button, IconButton, IconSelect, LinearIcon } from "./ui";
import { listTitle, TaskPlace, ViewHeader } from "./ViewHeader";

/** How far it is, by when it was started and done. */
const progressOf = (item: ActionItem): Progress => (item.doneAt ? "done" : item.startedAt ? "inProgress" : "toDo");

const progresses: [Progress, string][] = [
  ["toDo", "To do"],
  ["inProgress", "In progress"],
  ["done", "Done"],
];

function ProgressIcon({ progress, className }: { progress: Progress; className: string }) {
  if (progress === "done") return <CircleCheck className={cn("text-add", className)} />;
  if (progress === "inProgress") return <Contrast className={cn("text-accent", className)} />;
  return <Circle className={cn("text-fg-subtle", className)} />;
}

/** What there is to do: what's in progress and what isn't started, the most urgent first, then what agents suggest in runs you haven't reviewed, folded until you open it. */
export function ActionItems() {
  const s = useStore();
  const { freshenLinear, handWritten, actionAt, workspace } = s;
  const [unfolded, setUnfolded] = useState(false);
  useEffect(() => void freshenLinear(workspace), [freshenLinear, workspace]);
  const inFocus = focusedSpace(s);
  const items = s.actionItems
    .map((item) => ({ item, source: sourceOf(s, item) }))
    .filter(({ source }) => (handWritten ? !source : !inFocus || source?.task.spaceId === inFocus));
  const open = items.filter(({ item }) => !item.doneAt).sort(({ item: a }, { item: b }) => byPriority(a, b) || b.createdAt - a.createdAt);
  const done = items.filter(({ item }) => item.doneAt).sort(({ item: a }, { item: b }) => b.doneAt! - a.doneAt!);
  const suggested = s.runs.flatMap((run) => {
    const task = s.tasks.find((t) => t.id === run.taskId);
    if (!task || handWritten || (inFocus && task.spaceId !== inFocus) || runState(run, s.settings.runExpiryMinutes) !== "review") return [];
    return run.suggestions.filter((one) => !s.actionItems.some((item) => item.suggestionId === one.id)).map((suggestion) => ({ suggestion, run, task }));
  }).sort((a, b) => byPriority(a.suggestion, b.suggestion));
  const started = open.filter(({ item }) => item.startedAt);
  const toDo = open.filter(({ item }) => !item.startedAt);
  const listed = [...started, ...toDo, ...done];
  const shown = listed.find(({ item }) => item.id === actionAt?.id) ?? listed[0];

  return (
    <>
      <ViewHeader title="Tasks">
        <Button variant="primary" onClick={() => void s.createActionItem()}>
          <Plus className="size-3.5" /> New task
        </Button>
      </ViewHeader>
      <div className="relative flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto px-3 pt-3 pb-8">
          <Items title="In progress" list={started} shown={shown?.item} />
          <Items title="To do" list={toDo} shown={shown?.item} />
          {suggested.length > 0 && (
            <section className="mb-4">
              <h2>
                <button type="button" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)} className={cn(listTitle, "flex w-full items-center gap-1 rounded-lg text-left hover:bg-bg-hover")}>
                  Suggested <span className="tabular ml-1 text-[12px] font-normal text-fg-subtle">{suggested.length} in runs you haven't reviewed</span>
                  <ChevronRight className={cn("size-3.5 text-fg-subtle transition-transform", unfolded && "rotate-90")} />
                </button>
              </h2>
              {unfolded && suggested.map(({ suggestion, run, task }) => <SuggestedRow key={suggestion.id} suggestion={suggestion} run={run} task={task} />)}
            </section>
          )}
          <Items title="Done" list={done} shown={shown?.item} />
          {!listed.length && !suggested.length && <p className="p-2.5 text-[13px] text-fg-subtle">Nothing to do. Agents suggest tasks in their runs, and you can write your own.</p>}
        </div>
        <section aria-label="Details" className="flex min-w-0 flex-1 flex-col border-l border-border-subtle">
          {shown && <Detail key={shown.item.id} item={shown.item} source={shown.source} fresh={actionAt?.fresh && shown.item.id === actionAt.id} />}
        </section>
        <SaveError />
      </div>
    </>
  );
}

/** The action items that are equally far. */
function Items({ title, list, shown }: { title: string; list: { item: ActionItem; source: { task: Task } | null }[]; shown: ActionItem | undefined }) {
  if (!list.length) return null;
  return (
    <section className="mb-4">
      <h2 className={listTitle}>
        {title} <span className="tabular ml-1 text-[12px] font-normal text-fg-subtle">{list.length}</span>
      </h2>
      {list.map(({ item, source }) => (
        <Row key={item.id} item={item} task={source?.task} selected={item === shown} />
      ))}
    </section>
  );
}

const rowTitle = "mb-0.5 block text-[13px] leading-[18px] font-medium break-words";

/** What an agent suggests, before it's an action item. Its text leads to the run. */
function SuggestedRow({ suggestion, run, task }: { suggestion: Suggestion; run: Run; task: Task }) {
  const add = useStore((s) => s.addSuggestion);
  const showDue = useStore((s) => s.showDue);
  const [busy, setBusy] = useState(false);
  return (
    <div className="mb-0.5 flex items-start rounded-lg pr-2.5 hover:bg-bg-hover">
      <button type="button" onClick={() => showDue({ runId: run.id })} className="flex min-w-0 flex-1 gap-2.5 rounded-lg py-2 pr-2.5 pl-3.5 text-left">
        <span className="min-w-0 flex-1">
          <PriorityTag priority={suggestion.priority} />
          <span className={cn(rowTitle, "mt-1.5 text-fg")}>{suggestion.title}</span>
          <TaskPlace task={task} />
        </span>
      </button>
      <Button
        variant="outline"
        className="mt-2"
        disabled={busy}
        aria-label={`Add “${suggestion.title}”`}
        onClick={() => {
          setBusy(true);
          void add(suggestion).finally(() => setBusy(false));
        }}
      >
        <Plus className="size-3.5" /> Add
      </Button>
    </div>
  );
}

/** Has an agent do an action item, which marks it as in progress, and as done once you say that it is. */
function DelegateButton({ item }: { item: ActionItem }) {
  return (
    <PromptButton
      variant="outline"
      // As wide as when it says “Copied”, so the title beside it doesn't move.
      className="mt-1.5 mr-2.5 min-w-[94px] justify-center bg-bg"
      action="Delegate"
      icon={Bot}
      title={item.title}
      hint="Copies a prompt that has an agent do this task. Paste it into a Claude Code session on this Mac. It asks you before it marks the task as done."
      prompt={(workspace) => delegatePrompt(workspace, item)}
    />
  );
}

function Row({ item, task, selected }: { item: ActionItem; task: Task | undefined; selected: boolean }) {
  const set = useStore((s) => s.set);
  const setProgress = useStore((s) => s.setActionItemProgress);
  return (
    <div className={cn("mb-0.5 flex items-start rounded-lg", selected ? "bg-bg-active" : "hover:bg-bg-hover")}>
      <button
        type="button"
        aria-label={`${item.doneAt ? "Not done yet" : "Mark as done"}: ${item.title}`}
        onClick={() => void setProgress(item.id, item.doneAt ? "toDo" : "done")}
        className="grid size-[34px] shrink-0 place-items-center rounded-lg hover:*:text-fg"
      >
        <ProgressIcon progress={progressOf(item)} className="size-4" />
      </button>
      <button type="button" data-row aria-current={selected} onClick={() => set({ actionAt: { id: item.id } })} className="flex min-w-0 flex-1 gap-2.5 rounded-lg py-2 pr-2.5 pl-1 text-left">
        <PriorityIcon priority={item.priority} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className={cn(rowTitle, item.doneAt ? "text-fg-subtle line-through" : "text-fg")}>{item.title}</span>
          {task ? <TaskPlace task={task} /> : <span className="block text-[12px] text-fg-subtle">{item.suggestionId === null ? "Written by you" : "From a routine that was deleted"}</span>}
        </span>
        {item.ticket && <span className="tabular shrink-0 text-[12px] leading-[18px] text-fg-subtle">{item.ticket.name}</span>}
      </button>
      {!item.doneAt && <DelegateButton item={item} />}
    </div>
  );
}

function Detail({ item, source, fresh }: { item: ActionItem; source: { run: Run; task: Task } | null; fresh?: boolean }) {
  const set = useStore((s) => s.set);
  const update = useStore((s) => s.updateActionItem);
  const setProgress = useStore((s) => s.setActionItemProgress);
  const remove = useStore((s) => s.deleteActionItem);
  const [writing, setWriting] = useState<"title" | "description" | null>(fresh ? "title" : null);
  const title = "text-[16px] leading-[22px] font-semibold text-fg";
  const description = "text-[13px] leading-5 text-fg-muted";
  const done = () => setWriting(null);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-7">
        {writing === "title" ? (
          <Editable label="Title" value={item.title} focus fresh={fresh} onSave={(text) => void update(item.id, { title: text })} onDone={done} className={cn(title, "w-full")} />
        ) : (
          <button type="button" onClick={() => setWriting("title")} className={cn(title, "block w-full cursor-text text-left break-words")}>
            {item.title}
          </button>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <IconSelect label="Status" value={progressOf(item)} options={progresses} icon={<ProgressIcon progress={progressOf(item)} className="size-3.5" />} onChange={(progress) => void setProgress(item.id, progress)} />
          <PrioritySelect value={item.priority} onChange={(priority) => void update(item.id, { priority })} />
        </div>
        <Labels item={item} />
        <div className="mt-4">
          {writing === "description" ? (
            <Editable label="Description" value={item.description} multiline placeholder="Add a description" focus onSave={(text) => void update(item.id, { description: text })} onDone={done} className={cn(description, "min-h-20 w-full")} />
          ) : (
            <div
              role="button"
              tabIndex={0}
              aria-label="Description"
              onClick={() => setWriting("description")}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                setWriting("description");
              }}
              className="min-h-20 cursor-text"
            >
              {item.description ? <Markdown text={item.description} className={description} /> : <span className="text-[13px] text-fg-faint">Add a description</span>}
            </div>
          )}
        </div>
        {source && (
          <section className="mt-6">
            <h3 className="mb-2 text-[13px] font-semibold text-fg">Where it comes from</h3>
            <button type="button" onClick={() => set({ history: { taskId: null, runId: source.run.id } })} className="flex w-full items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 text-left hover:border-border-strong">
              <RunIcon run={source.run} className="mt-0.5 size-3.5" />
              <span className="min-w-0 flex-1">
                <span className={cn(rowTitle, "text-fg")}>{source.task.title}</span>
                <TaskPlace task={source.task} />
              </span>
              <span className="shrink-0 text-[12px] leading-[18px] text-fg-subtle">{timeAgo(source.run.startedAt)}</span>
            </button>
          </section>
        )}
      </div>
      <LinearSection item={item} />
      <div className="flex items-end justify-between gap-2 border-t border-border-subtle py-2.5 pr-5 pl-3.5 text-[12.5px]">
        <div className="min-w-32">
          <DeleteItem label="Delete" title={`Delete “${item.title}”?`} warning={item.ticket ? `${item.ticket.name} stays in Linear.` : "This can't be undone."} onDelete={() => void remove(item.id)} />
        </div>
        <Button variant="outline" onClick={() => void setProgress(item.id, item.doneAt ? "toDo" : "done")}>
          {item.doneAt ? <Circle className="size-3.5" /> : <CircleCheck className="size-3.5 text-add" />}
          {item.doneAt ? "Not done yet" : "Mark as done"}
        </Button>
      </div>
    </div>
  );
}

/** Copies `text`, and shows for a moment that it did. */
function CopyButton({ label, text, icon: Icon, onError }: { label: string; text: string; icon: LucideIcon; onError: (error: string | null) => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => {
        onError(null);
        setCopied(true);
      },
      (e) => onError(`It wasn't copied: ${e}`),
    );
  return (
    <IconButton label={copied ? "Copied" : label} className="size-7" onClick={() => void copy()}>
      {copied ? <Check className="size-3.5 text-add" /> : <Icon className="size-3.5" />}
    </IconButton>
  );
}

/** Nothing at all where Linear isn't connected and you don't want to be told. */
function LinearSection({ item }: { item: ActionItem }) {
  const linear = useStore((s) => linearIn(s, s.workspace));
  const dismissed = useStore((s) => s.linearDismissed.includes(s.workspace));
  if (dismissed && !item.ticket && (!linear || ("teams" in linear && !linear.teams))) return null;
  return (
    <div className="border-t border-border-subtle px-5 py-3">
      <Linear item={item} />
    </div>
  );
}

/** An action item's ticket in Linear, or what it takes to create it. */
function Linear({ item }: { item: ActionItem }) {
  const workspace = useStore((s) => s.workspace);
  const linear = useStore((s) => linearIn(s, s.workspace));
  const set = useStore((s) => s.set);
  const createTicket = useStore((s) => s.createTicket);
  const loadLinear = useStore((s) => s.loadLinear);
  const dismiss = useStore((s) => s.dismissLinear);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };
  const says = (text: string | null) => text && <p role="alert" className="mt-2 text-[12px] break-words text-del">{text}</p>;

  if (item.ticket) {
    return (
      <>
        <div className="flex items-center gap-1">
          <Button variant="outline" title={item.ticket.url} aria-label={`Open ${item.ticket.name} in Linear`} className="mr-1" onClick={() => void attempt(() => api.openTicket(item.id))}>
            <LinearIcon /> {item.ticket.name}
          </Button>
          <CopyButton label={`Copy ${item.ticket.name}`} text={item.ticket.name} icon={Copy} onError={setError} />
          <CopyButton label="Copy link" text={item.ticket.url} icon={Link} onError={setError} />
        </div>
        {says(error)}
      </>
    );
  }
  if (!linear) return <p className="text-[12px] leading-7 text-fg-subtle">Asking Linear…</p>;
  if ("locked" in linear) return <KeychainNotice of={workspace} />;
  const connected = "labels" in linear;
  const team = connected ? linear.teams.find((t) => t.id === linear.team) : undefined;
  // What the ticket gets by the settings, rather than from Linear or the action item.
  const picked = connected ? [linear.status?.name, priorities.find(([p]) => p === linear.priority)?.[1]].filter(Boolean) : [];
  if (!team) {
    const failed = "error" in linear;
    return (
      <div className="flex items-center gap-3">
        <span className={cn("min-w-0 flex-1 text-[12px] break-words", failed ? "text-del" : "text-fg-subtle")}>
          {failed ? linear.error : connected ? "Pick the Linear team that your tickets go to." : "Connect Linear to turn tasks into tickets."}
        </span>
        <Button variant="outline" className="shrink-0" onClick={() => set({ settingsOf: "integrations" })}>
          Open Settings
        </Button>
        {!failed && !connected && (
          <IconButton label="Don't show this in this workspace" className="-ml-1.5 size-7 shrink-0" onClick={dismiss}>
            <X className="size-3.5" />
          </IconButton>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="flex items-center gap-2.5">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            void attempt(async () => {
              try {
                await createTicket(item.id, team.id);
              } catch (e) {
                // If macOS has to ask again or a label is gone, this shows it.
                void loadLinear(workspace);
                throw e;
              }
            })
          }
        >
          {busy ? "Creating…" : "Create Linear ticket"}
        </Button>
        <span className="min-w-0 truncate text-[12px] text-fg-subtle">in {[team.name, ...picked].join(" · ")}</span>
      </div>
      {says(error)}
    </>
  );
}
