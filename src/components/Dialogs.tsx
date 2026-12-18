import * as Dialog from "@radix-ui/react-dialog";
import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn, plural } from "../lib/utils";
import { hasAgents, useStore } from "../store";
import { Button, Kbd } from "./ui";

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
    [["G"], "New group"],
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
  return (
    <Sheet open={editing !== null} onClose={() => edit(null)} title={editing ? `${editing.id ? "Edit" : "New"} ${names[editing.type]}` : ""} className="w-[520px]">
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

function SpaceSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const spaces = useStore((s) => s.spaces);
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

/** A group stays in its problem space once it's created. */
function AreaForm({ id, spaceId: given }: { id?: string; spaceId?: string }) {
  const s = useStore();
  const group = s.areas.find((a) => a.id === id);
  const [name, setName] = useState(group?.name ?? "");
  const [spaceId, setSpaceId] = useState(group?.spaceId ?? given ?? s.spaces[0].id);
  return (
    <EditForm
      saveLabel={group ? "Save" : "Create group"}
      ready={!!name.trim()}
      onSave={() => s.saveArea(id ?? null, spaceId, name.trim())}
      onDelete={group && (() => s.deleteArea(group.id))}
      deleteWarning={s.tasks.some((t) => t.areaId === id) ? "Its tasks stay in the problem space, in no group." : undefined}
    >
      <Field label="Name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Session recordings" className={field} />
      </Field>
      {!group && <SpaceSelect value={spaceId} onChange={setSpaceId} />}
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
      <div className="grid grid-cols-2 gap-3">
        <SpaceSelect value={spaceId} onChange={(next) => (setSpaceId(next), setAreaId(""))} />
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
      </div>
    </EditForm>
  );
}
