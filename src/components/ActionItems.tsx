import { Circle, CircleCheck, ExternalLink, History, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { cn, plural } from "../lib/utils";
import { useStore } from "../store";
import type { ActionItem } from "../types";
import { SaveError, Sheet } from "./Dialogs";
import { Editable } from "./Editable";
import { KeychainNotice } from "./KeychainNotice";
import { DeleteItem } from "./LookMenu";
import { Markdown } from "./Markdown";
import { priorities, PriorityIcon } from "./Priority";
import { Button, IconButton } from "./ui";

/** What there is to do: first what isn't done, the most urgent first. */
export function ActionItems() {
  const list = useStore((s) => s.actionList);
  return list && <List selected={list.id} fresh={list.fresh} />;
}

/** Without a priority comes after low, as in Linear. */
const rank = (item: ActionItem) => item.priority || 5;

function List({ selected, fresh }: { selected: string | null; fresh?: boolean }) {
  const set = useStore((s) => s.set);
  const all = useStore((s) => s.actionItems);
  const create = useStore((s) => s.createActionItem);
  const loadLinear = useStore((s) => s.loadLinear);
  useEffect(() => void loadLinear(), [loadLinear]);
  const items = [...all].sort((a, b) => (a.doneAt ? 1 : 0) - (b.doneAt ? 1 : 0) || (b.doneAt ?? 0) - (a.doneAt ?? 0) || rank(a) - rank(b) || b.createdAt - a.createdAt);
  const shown = items.find((item) => item.id === selected) ?? items[0];
  const open = items.filter((item) => !item.doneAt).length;
  const close = () => set({ actionList: null });

  return (
    <Sheet open onClose={close} title="Action items" className="flex h-[85vh] w-[min(1000px,calc(100vw-48px))] flex-col">
      <p className="mt-0.5 text-[12px] text-fg-subtle">{items.length ? `${open} to do` : "Agents suggest them in their runs, and you can write your own."}</p>
      {shown ? (
        <div className="mt-3 -mx-5 -mb-5 flex min-h-0 flex-1 border-t border-border-subtle">
          <div className="w-80 shrink-0 overflow-y-auto border-r border-border-subtle p-2">
            {items.map((item) => (
              <Row key={item.id} item={item} selected={item === shown} onClick={() => set({ actionList: { id: item.id } })} />
            ))}
          </div>
          <Detail key={shown.id} item={shown} fresh={fresh && shown.id === selected} />
        </div>
      ) : (
        <p className="m-auto text-[13px] text-fg-subtle">Nothing to do yet.</p>
      )}
      <SaveError />
      {/* Last, so that the dialog opens with the list in focus. */}
      <div className="absolute top-4 right-4 flex items-center gap-1">
        <Button onClick={() => void create()}>
          <Plus className="size-3.5" /> New action item
        </Button>
        <IconButton label="Close" shortcut="Esc" onClick={close}>
          <X className="size-4" />
        </IconButton>
      </div>
    </Sheet>
  );
}

function Row({ item, selected, onClick }: { item: ActionItem; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={selected}
      onClick={onClick}
      className={cn("mb-px flex w-full items-start gap-2 rounded-lg p-2 text-left", selected ? "bg-bg-active ring-1 ring-border ring-inset" : "hover:bg-bg-hover", item.doneAt && "opacity-60")}
    >
      {item.doneAt ? <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-add" /> : <PriorityIcon priority={item.priority} className="mt-0.5" />}
      <span className={cn("line-clamp-2 min-w-0 flex-1 text-[13px] leading-[18px] break-words text-fg-muted", item.doneAt && "line-through")}>{item.title}</span>
      {item.ticket && <span className="tabular shrink-0 text-[11.5px] leading-[18px] text-fg-subtle">{item.ticket.name}</span>}
    </button>
  );
}

function Detail({ item, fresh }: { item: ActionItem; fresh?: boolean }) {
  const set = useStore((s) => s.set);
  const update = useStore((s) => s.updateActionItem);
  const setDone = useStore((s) => s.setActionItemDone);
  const remove = useStore((s) => s.deleteActionItem);
  const run = useStore((s) => s.runs.find((r) => r.suggestions.some((suggestion) => suggestion.id === item.suggestionId)));
  const task = useStore((s) => s.tasks.find((t) => t.id === run?.taskId));
  const [writing, setWriting] = useState<"title" | "description" | null>(fresh ? "title" : null);
  const title = "text-[16px] leading-[22px] font-semibold text-fg";
  const description = "text-[13px] leading-5 text-fg-muted";
  const done = () => setWriting(null);

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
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
        {run && task && (
          <button type="button" onClick={() => set({ actionList: null, history: { taskId: null, runId: run.id } })} className="mt-4 flex max-w-full items-center gap-1.5 text-[12px] text-fg-subtle hover:text-fg">
            <History className="size-3.5 shrink-0" />
            <span className="truncate">Suggested by a run of “{task.title}”</span>
          </button>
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
    const toSettings = () => set({ actionList: null, settingsOf: "integrations" });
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
