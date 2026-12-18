import * as Dialog from "@radix-ui/react-dialog";
import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn, plural } from "../lib/utils";
import { canGroup, groupableTasks, hasAgents, useStore } from "../store";
import type { Space } from "../types";
import { Button, CheckBox, Kbd } from "./ui";

function Sheet({ open, onClose, title, children, className }: { open: boolean; onClose: () => void; title: string; children: ReactNode; className?: string }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} className={cn("fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-bg-raised p-5 shadow-2xl shadow-black/40", className)}>
          <Dialog.Title className="text-[14px] font-semibold text-fg">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const create: [string, [string[], string][]] = [
  "Create",
  [
    [["T"], "New task"],
    [["G"], "Group tasks, once there are three"],
    [["S"], "New problem space"],
  ],
];

const move: [string[], string][] = [
  [["]", "["], "Next or previous problem space"],
  [["1", "…", "9"], "Go to a problem space"],
  [["0"], "Whole board"],
  [["Esc"], "Step out"],
];

/** In the sample, where there are problems and findings to act on. */
const shortcuts: typeof create[] = [
  [
    "Move",
    [
      [["J", "K"], "Next or previous problem or finding"],
      [["N"], "Next new one"],
      ...move,
    ],
  ],
  [
    "Decide",
    [
      [["E"], "Resolve"],
      [["D"], "Dismiss"],
    ],
  ],
  [
    "Show",
    [
      [["P"], "Only problems"],
      [["F"], "Only findings"],
      [["R"], "Resolved and dismissed"],
      [["L"], "Agent log"],
    ],
  ],
  create,
];

export function ShortcutsDialog() {
  const open = useStore((s) => s.shortcutsOpen);
  const set = useStore((s) => s.set);
  return (
    <Sheet open={open} onClose={() => set({ shortcutsOpen: false })} title="Keyboard shortcuts" className="w-[420px]">
      {(hasAgents ? shortcuts : [["Move", move], create] as typeof shortcuts).map(([group, rows]) => (
        <div key={group} className="mt-4">
          <div className="mb-1 text-[11px] font-semibold tracking-wide text-fg-faint uppercase">{group}</div>
          {rows.map(([keys, what]) => (
            <div key={what} className="flex h-7 items-center justify-between text-[12px] text-fg-muted">
              {what}
              <span className="flex gap-1">
                {keys.map((key) => (key === "…" ? <span key={key} className="text-fg-faint">…</span> : <Kbd key={key}>{key}</Kbd>))}
              </span>
            </div>
          ))}
        </div>
      ))}
    </Sheet>
  );
}

const field = "h-8 w-full rounded-md border border-border bg-bg-inset px-2 text-[13px] text-fg outline-none focus:border-accent";

/** Grows with its text from three lines to half the window, then scrolls. */
const textArea = cn(field, "selectable field-sizing-content h-auto max-h-[50vh] min-h-[74px] resize-none py-1.5 leading-5");

/** The dialog that creates or changes a problem space, a group or a task. */
export function EditDialog() {
  const editing = useStore((s) => s.editing);
  const edit = useStore((s) => s.edit);
  const names = { space: "problem space", area: "group", task: "task" };
  const title = editing && (editing.type === "area" && !editing.id ? "Group tasks" : `${editing.id ? "Edit" : "New"} ${names[editing.type]}`);
  return (
    <Sheet open={editing !== null} onClose={() => edit(null)} title={title ?? ""} className="w-[520px]">
      {editing?.type === "space" && <SpaceForm id={editing.id} />}
      {editing?.type === "area" && <AreaForm {...editing} />}
      {editing?.type === "task" && <TaskForm {...editing} />}
    </Sheet>
  );
}

/** Fields over the buttons every one of these dialogs has. Return in a one-line field saves, as does ⌘Return anywhere. */
function EditForm({
  saveLabel,
  ready,
  onSave,
  onDelete,
  deleteWarning,
  children,
}: {
  saveLabel: string;
  ready: boolean;
  onSave: () => Promise<void>;
  onDelete?: () => Promise<void>;
  /** What deleting takes along: asked about before it's done. */
  deleteWarning?: string;
  children: ReactNode;
}) {
  const edit = useStore((s) => s.edit);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      edit(null);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  const save = () => {
    if (ready && !busy) void run(onSave);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.metaKey) {
          e.preventDefault();
          save();
        }
      }}
    >
      <div className="mt-4 flex flex-col gap-4 text-[12px]">{children}</div>
      {(error || confirming) && <p className="mt-4 text-[12px] text-del">{error ?? deleteWarning}</p>}
      <div className="mt-5 flex items-center justify-end gap-2">
        {onDelete && (
          <Button className="mr-auto text-del hover:text-del" disabled={busy} onClick={() => (deleteWarning && !confirming ? setConfirming(true) : void run(onDelete))}>
            <Trash2 className="size-3.5" /> {confirming ? "Delete anyway" : "Delete"}
          </Button>
        )}
        <Button onClick={() => edit(null)}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!ready || busy}>
          {saveLabel}
        </Button>
      </div>
    </form>
  );
}

const markdownHint = "Markdown works: - lists, **bold**, `code` and ``` blocks";

function Field({ label, optional, hint, children }: { label: string; optional?: boolean; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium text-fg-muted">
        {label} {optional && <span className="font-normal text-fg-faint">optional</span>}
      </span>
      {children}
      {hint && <span className="text-[11px] text-fg-faint">{hint}</span>}
    </label>
  );
}

function SpaceForm({ id }: { id?: string }) {
  const s = useStore();
  const space = s.spaces.find((sp) => sp.id === id);
  const [name, setName] = useState(space?.name ?? "");
  const [question, setQuestion] = useState(space?.question ?? "");
  const groups = s.areas.filter((a) => a.spaceId === id).length;
  const tasks = s.tasks.filter((t) => t.spaceId === id).length;
  return (
    <EditForm
      saveLabel={space ? "Save" : "Create problem space"}
      ready={!!name.trim()}
      onSave={() => s.saveSpace(id ?? null, name.trim(), question.trim())}
      onDelete={space && (() => s.deleteSpace(space.id))}
      deleteWarning={groups + tasks > 0 ? `This also deletes its ${plural(groups, "group")} and ${plural(tasks, "task")}. It can't be undone.` : undefined}
    >
      <Field label="Name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Checkout" className={field} />
      </Field>
      <Field label="What do you want to understand?" optional hint={markdownHint}>
        <textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={4} placeholder="Why do shoppers leave with a full cart?" className={textArea} />
      </Field>
    </EditForm>
  );
}

function SpaceSelect({ spaces, value, onChange }: { spaces: Space[]; value: string; onChange: (id: string) => void }) {
  return (
    <Field label="Problem space">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={field}>
        {spaces.map((space) => (
          <option key={space.id} value={space.id}>
            {space.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Names a group and ticks the tasks in it. It stays in its problem space once it's created. */
function AreaForm({ id, spaceId: given }: { id?: string; spaceId?: string }) {
  const s = useStore();
  const group = s.areas.find((a) => a.id === id);
  const [name, setName] = useState(group?.name ?? "");
  const [spaceId, setSpaceId] = useState(group?.spaceId ?? given ?? s.spaces[0].id);
  const tasks = groupableTasks(s.tasks, spaceId);
  const [chosen, setChosen] = useState(() => (group ? tasks.filter((t) => t.areaId === group.id).map((t) => t.id) : []));
  const spaces = s.spaces.filter((space) => canGroup(s.tasks, space.id));
  const toggle = (task: string) => setChosen((now) => (now.includes(task) ? now.filter((t) => t !== task) : [...now, task]));
  return (
    <EditForm
      saveLabel={group ? "Save" : "Create group"}
      ready={!!name.trim() && (!!group || chosen.length > 0)}
      onSave={() => s.saveArea(id ?? null, spaceId, name.trim(), chosen)}
      onDelete={group && (() => s.deleteArea(group.id))}
      deleteWarning={s.tasks.some((t) => t.areaId === id) ? "Its tasks stay in the problem space, in no group." : undefined}
    >
      <Field label="Group name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Session recordings" className={field} />
      </Field>
      {!group && spaces.length > 1 && <SpaceSelect spaces={spaces} value={spaceId} onChange={(next) => (setSpaceId(next), setChosen([]))} />}
      {tasks.length > 0 && (
        <div role="group" aria-label="Tasks in it" className="flex flex-col gap-1.5">
          <span className="font-medium text-fg-muted">Tasks in it</span>
          <div className="max-h-[40vh] overflow-y-auto rounded-md border border-border bg-bg-inset p-1">
            {tasks.map((task) => {
              const other = task.areaId !== id && s.areas.find((a) => a.id === task.areaId);
              return (
                <button
                  key={task.id}
                  type="button"
                  role="checkbox"
                  aria-checked={chosen.includes(task.id)}
                  onClick={() => toggle(task.id)}
                  className="flex min-h-7 w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[13px] text-fg-muted hover:bg-bg-hover hover:text-fg"
                >
                  <CheckBox checked={chosen.includes(task.id)} />
                  <span className="min-w-0 flex-1 break-words">{task.title}</span>
                  {other && <span className="max-w-32 shrink-0 truncate text-[11px] text-fg-faint">in {other.name}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </EditForm>
  );
}

function TaskForm({ id, spaceId: givenSpace, areaId: givenArea }: { id?: string; spaceId?: string; areaId?: string }) {
  const s = useStore();
  const task = s.tasks.find((t) => t.id === id);
  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [spaceId, setSpaceId] = useState(task?.spaceId ?? givenSpace ?? s.spaces[0].id);
  const [areaId, setAreaId] = useState(task?.areaId ?? givenArea ?? "");
  const groups = s.areas.filter((a) => a.spaceId === spaceId);
  return (
    <EditForm
      saveLabel={task ? "Save" : "Add task"}
      ready={!!title.trim()}
      onSave={() => s.saveTask(id ?? null, spaceId, areaId || null, title.trim(), notes.trim())}
      onDelete={task && (() => s.deleteTask(task.id))}
      deleteWarning={task && "This can't be undone."}
    >
      <Field label="Task">
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Watch 20 sessions that end at payment" className={field} />
      </Field>
      <Field label="Details" optional hint={markdownHint}>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} className={textArea} />
      </Field>
      <div className={cn("grid gap-3", groups.length > 0 && "grid-cols-2")}>
        <SpaceSelect spaces={s.spaces} value={spaceId} onChange={(next) => (setSpaceId(next), setAreaId(""))} />
        {groups.length > 0 && (
          <Field label="Group">
            <select value={areaId} onChange={(e) => setAreaId(e.target.value)} className={field}>
              <option value="">No group</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
    </EditForm>
  );
}
