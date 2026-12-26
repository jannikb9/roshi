import { Circle, CircleCheck, ExternalLink, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { cn, plural, runState, timeAgo } from "../lib/utils";
import { focusedSpace, sourceOf, useStore } from "../store";
import type { ActionItem, Run, Suggestion, Task } from "../types";
import { SaveError } from "./Dialogs";
import { Editable } from "./Editable";
import { KeychainNotice } from "./KeychainNotice";
import { DeleteItem } from "./LookMenu";
import { Markdown } from "./Markdown";
import { priorities, PriorityIcon } from "./Priority";
import { RunIcon } from "./RunHistory";
import { Button } from "./ui";
import { listTitle, TaskPlace, ViewHeader } from "./ViewHeader";

/** Without a priority comes after low, as in Linear. */
const rank = (item: ActionItem) => item.priority || 5;

/** What there is to do: what agents suggest in runs you haven't reviewed, then what isn't done, the most urgent first. */
export function ActionItems() {
  const s = useStore();
  const { loadLinear, handWritten, actionAt } = s;
  useEffect(() => void loadLinear(), [loadLinear]);
  const inFocus = focusedSpace(s);
  const items = s.actionItems
    .map((item) => ({ item, source: sourceOf(s, item) }))
    .filter(({ source }) => (handWritten ? !source : !inFocus || source?.task.spaceId === inFocus));
  const open = items.filter(({ item }) => !item.doneAt).sort(({ item: a }, { item: b }) => rank(a) - rank(b) || b.createdAt - a.createdAt);
  const done = items.filter(({ item }) => item.doneAt).sort(({ item: a }, { item: b }) => b.doneAt! - a.doneAt!);
  const suggested = s.runs.flatMap((run) => {
    const task = s.tasks.find((t) => t.id === run.taskId);
    if (!task || handWritten || (inFocus && task.spaceId !== inFocus) || runState(run, s.settings.runExpiryMinutes) !== "review") return [];
    return run.suggestions.filter((one) => !s.actionItems.some((item) => item.suggestionId === one.id)).map((suggestion) => ({ suggestion, run, task }));
  });
  const listed = [...open, ...done];
  const shown = listed.find(({ item }) => item.id === actionAt?.id) ?? listed[0];

  return (
    <>
      <ViewHeader title="Action items">
        <Button variant="primary" onClick={() => void s.createActionItem()}>
          <Plus className="size-3.5" /> New action item
        </Button>
      </ViewHeader>
      <div className="relative flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto px-3 pt-3 pb-8">
          {suggested.length > 0 && (
            <section className="mb-4">
              <h2 className={listTitle}>
                Suggested <span className="ml-1 text-[12px] font-normal text-fg-subtle">in runs you haven't reviewed</span>
              </h2>
              {suggested.map(({ suggestion, run, task }) => (
                <SuggestedRow key={suggestion.id} suggestion={suggestion} run={run} task={task} />
              ))}
            </section>
          )}
          {(
            [
              ["To do", open],
              ["Done", done],
            ] as const
          ).map(
            ([title, list]) =>
              list.length > 0 && (
                <section key={title} className="mb-4">
                  <h2 className={listTitle}>
                    {title} <span className="tabular ml-1 text-[12px] font-normal text-fg-subtle">{list.length}</span>
                  </h2>
                  {list.map(({ item, source }) => (
                    <Row key={item.id} item={item} task={source?.task} selected={item === shown?.item} />
                  ))}
                </section>
              ),
          )}
          {!listed.length && !suggested.length && <p className="p-2.5 text-[13px] text-fg-subtle">Nothing to do. Agents suggest action items in their runs, and you can write your own.</p>}
        </div>
        <section aria-label="Details" className="flex min-w-0 flex-1 flex-col border-l border-border-subtle">
          {shown && <Detail key={shown.item.id} item={shown.item} source={shown.source} fresh={actionAt?.fresh && shown.item.id === actionAt.id} />}
        </section>
        <SaveError />
      </div>
    </>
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
        <PriorityIcon priority={suggestion.priority} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className={cn(rowTitle, "text-fg")}>{suggestion.title}</span>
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

function Row({ item, task, selected }: { item: ActionItem; task: Task | undefined; selected: boolean }) {
  const set = useStore((s) => s.set);
  const setDone = useStore((s) => s.setActionItemDone);
  const Mark = item.doneAt ? CircleCheck : Circle;
  return (
    <div className={cn("mb-0.5 flex items-start rounded-lg", selected ? "bg-bg-active" : "hover:bg-bg-hover")}>
      <button
        type="button"
        aria-label={`${item.doneAt ? "Not done yet" : "Mark as done"}: ${item.title}`}
        onClick={() => void setDone(item.id, !item.doneAt)}
        className={cn("grid size-[34px] shrink-0 place-items-center rounded-lg hover:text-fg", item.doneAt ? "text-add" : "text-fg-subtle")}
      >
        <Mark className="size-4" />
      </button>
      <button type="button" data-row aria-current={selected} onClick={() => set({ actionAt: { id: item.id } })} className="flex min-w-0 flex-1 gap-2.5 rounded-lg py-2 pr-2.5 pl-1 text-left">
        <PriorityIcon priority={item.priority} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className={cn(rowTitle, item.doneAt ? "text-fg-subtle line-through" : "text-fg")}>{item.title}</span>
          {task ? <TaskPlace task={task} /> : <span className="block text-[12px] text-fg-subtle">{item.suggestionId === null ? "Written by you" : "From a task that was deleted"}</span>}
        </span>
        {item.ticket && <span className="tabular shrink-0 text-[12px] leading-[18px] text-fg-subtle">{item.ticket.name}</span>}
      </button>
    </div>
  );
}

function Detail({ item, source, fresh }: { item: ActionItem; source: { run: Run; task: Task } | null; fresh?: boolean }) {
  const set = useStore((s) => s.set);
  const update = useStore((s) => s.updateActionItem);
  const setDone = useStore((s) => s.setActionItemDone);
  const remove = useStore((s) => s.deleteActionItem);
  const [writing, setWriting] = useState<"title" | "description" | null>(fresh ? "title" : null);
  const title = "text-[16px] leading-[22px] font-semibold text-fg";
  const description = "text-[13px] leading-5 text-fg-muted";
  const done = () => setWriting(null);

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-7">
        {writing === "title" ? (
          <Editable label="Title" value={item.title} focus fresh={fresh} onSave={(text) => void update(item.id, { title: text })} onDone={done} className={cn(title, "w-full")} />
        ) : (
          <button type="button" onClick={() => setWriting("title")} className={cn(title, "block w-full cursor-text text-left break-words")}>
            {item.title}
          </button>
        )}
        <div role="radiogroup" aria-label="Priority" className="mt-3 -ml-2 flex flex-wrap">
          {priorities.map(([priority, label]) => (
            <button
              key={priority}
              type="button"
              role="radio"
              aria-checked={priority === item.priority}
              onClick={() => void update(item.id, { priority })}
              className={cn("flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px]", priority === item.priority ? "bg-bg-active font-medium text-fg" : "text-fg-subtle hover:bg-bg-hover hover:text-fg")}
            >
              <PriorityIcon priority={priority} />
              {label}
            </button>
          ))}
        </div>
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
      <div className="border-t border-border-subtle px-5 py-3">
        <Linear item={item} />
      </div>
      <div className="flex items-end justify-between gap-2 border-t border-border-subtle py-2.5 pr-5 pl-3.5 text-[12.5px]">
        <div className="min-w-32">
          <DeleteItem label="Delete" warning={item.ticket ? `${item.ticket.name} stays in Linear.` : "This can't be undone."} onDelete={() => void remove(item.id)} />
        </div>
        <Button variant="outline" onClick={() => void setDone(item.id, !item.doneAt)}>
          {item.doneAt ? <Circle className="size-3.5" /> : <CircleCheck className="size-3.5 text-add" />}
          {item.doneAt ? "Not done yet" : "Mark as done"}
        </Button>
      </div>
    </div>
  );
}

/** The team that the last ticket went to, which the next one likely goes to as well. */
const TEAM = "linear-team";

/** An action item's ticket in Linear, or what it takes to create it. */
function Linear({ item }: { item: ActionItem }) {
  const linear = useStore((s) => s.linear);
  const set = useStore((s) => s.set);
  const createTicket = useStore((s) => s.createTicket);
  const loadLinear = useStore((s) => s.loadLinear);
  const [chosen, setChosen] = useState(() => localStorage.getItem(TEAM));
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
        <Button variant="outline" title={item.ticket.url} onClick={() => void attempt(() => api.openTicket(item.id))}>
          {item.ticket.name} in Linear <ExternalLink className="size-3.5" />
        </Button>
        {says(error)}
      </>
    );
  }
  if (!linear) return <p className="text-[12px] leading-7 text-fg-subtle">Asking Linear for your teams…</p>;
  if ("locked" in linear) return <KeychainNotice />;
  if ("error" in linear || !linear.teams) {
    const toSettings = () => set({ settingsOf: "integrations" });
    return (
      <div className="flex items-center gap-3">
        <span className={cn("min-w-0 flex-1 text-[12px] break-words", "error" in linear ? "text-del" : "text-fg-subtle")}>
          {"error" in linear ? linear.error : "Connect Linear to turn action items into tickets."}
        </span>
        <Button variant="outline" className="shrink-0" onClick={toSettings}>
          Open Settings
        </Button>
      </div>
    );
  }
  const { teams } = linear;
  const team = teams.find((t) => t.id === chosen) ?? teams[0];
  return (
    <>
      <div className="flex items-center gap-2">
        {team ? (
          <>
            <select
              aria-label="Team"
              value={team.id}
              onChange={(e) => setChosen(e.target.value)}
              className="h-7 max-w-48 min-w-0 rounded-md border border-border bg-bg px-1.5 text-[12px] text-fg-muted"
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void attempt(async () => {
                  try {
                    await createTicket(item.id, team.id);
                  } catch (e) {
                    // If macOS has to ask again, this says so.
                    void loadLinear();
                    throw e;
                  }
                  localStorage.setItem(TEAM, team.id);
                })
              }
            >
              {busy ? "Creating…" : "Create Linear ticket"}
            </Button>
          </>
        ) : (
          <span className="text-[12px] text-fg-subtle">This API key reaches {plural(0, "team")} in Linear.</span>
        )}
      </div>
      {says(error)}
    </>
  );
}
