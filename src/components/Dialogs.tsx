import * as Dialog from "@radix-ui/react-dialog";
import { useRef, useState, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { hasAgents, useStore } from "../store";
import type { Task } from "../types";
import { MarkdownField } from "./MarkdownField";
import { Button, Kbd } from "./ui";

/** Whether something is being written in place: then Esc only ends that. */
const isWriting = () => !!document.activeElement?.matches("[data-editing]");

export function Sheet({ open, onClose, keep, quiet, title, children, className }: { open: boolean; onClose: () => void; /** Clicking beside it doesn't close it. */ keep?: boolean; /** It opens by itself, so no button gets the keys: they may be meant for something else. */ quiet?: boolean; title: string; children: ReactNode; className?: string }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => { if (!quiet) return; e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }} onInteractOutside={(e) => keep && e.preventDefault()} onEscapeKeyDown={(e) => isWriting() && e.preventDefault()} className={cn("fixed top-1/2 left-1/2 z-50 outline-none -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-bg-raised p-5 shadow-2xl shadow-black/40", className)}>
          <Dialog.Title className="text-[14px] font-semibold text-fg">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Asks before something is deleted. The first button has the keys, so Return doesn't delete. */
export function ConfirmDelete({ title, text, busy, onCancel, onDelete }: { title: string; text: string; busy?: boolean; onCancel: () => void; onDelete: () => void }) {
  return (
    <Sheet open onClose={onCancel} title={title} className="w-[400px] max-w-[calc(100vw-32px)] break-words">
      <p className="mt-1.5 text-[12.5px] leading-[19px] text-fg-muted">{text}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" disabled={busy} onClick={onDelete}>
          Delete
        </Button>
      </div>
    </Sheet>
  );
}

/** Asks for the menus, which are closed by then. */
export function DeleteDialog() {
  const deleting = useStore((s) => s.deleting);
  const set = useStore((s) => s.set);
  if (!deleting) return null;
  const close = () => set({ deleting: null });
  return (
    <ConfirmDelete
      title={deleting.title}
      text={deleting.text}
      onCancel={close}
      onDelete={() => {
        close();
        deleting.onDelete();
      }}
    />
  );
}

/** Why the last change was undone, for a dialog that covers where the board says it. */
export function SaveError() {
  const saveError = useStore((s) => s.saveError);
  const set = useStore((s) => s.set);
  if (!saveError) return null;
  return (
    <div role="alert" className="absolute bottom-3 left-3 flex max-w-96 items-center gap-2 rounded-lg border border-border bg-bg-raised py-1.5 pr-1.5 pl-3 text-[12px] text-del shadow-lg shadow-black/20">
      <span className="min-w-0 break-words">{saveError}</span>
      <Button onClick={() => set({ saveError: null })}>OK</Button>
    </div>
  );
}

const create: [string, [string[], string][]] = [
  "Create",
  [
    [["R"], "New routine"],
    [["G"], "New group"],
    [["S"], "New topic"],
  ],
];

const move: [string[], string][] = [
  [["W"], "Workspaces"],
  [["B"], "Board"],
  [["Q"], "Queue"],
  [["T"], "Tasks"],
  [["]", "["], "Next or previous topic"],
  [["1", "…", "9"], "Go to a topic, in the order of the sidebar"],
  [["0"], "All topics"],
  [["Esc"], "Step out"],
  [["H"], "Run history"],
  [["F"], "Report in full width, in the queue"],
  [["⌘", "S"], "Save the board"],
  [["⇧", "⌘", "S"], "Revisions"],
  [["⌘", ","], "Settings"],
];

/** In the sample, where there are problems and findings to act on. */
const shortcuts: typeof create[] = [
  [
    "Move",
    [
      [["J", "K"], "Next or previous problem or finding, or in a list"],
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
      [["V"], "Resolved and dismissed"],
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
      {(hasAgents ? shortcuts : [["Move", [...move, [["J", "K"], "Next or previous in a list"]]], create] as typeof shortcuts).map(([group, rows]) => (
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

/** Where a task's instructions are written. Its Markdown shows formatted as you write it, as a description's does. */
export function AgentPromptDialog() {
  const task = useStore((s) => s.tasks.find((t) => t.id === s.promptOf));
  return task ? <AgentPrompt key={task.id} task={task} /> : null;
}

function AgentPrompt({ task }: { task: Task }) {
  const set = useStore((s) => s.set);
  const update = useStore((s) => s.updateTask);
  const saveError = useStore((s) => s.saveError);
  const [text, setText] = useState(task.agentPrompt ?? "");
  const [failed, setFailed] = useState(false);
  const close = () => set({ promptOf: null });
  const save = async () => {
    await update(task.id, { agentPrompt: text.trim() });
    // What was written stays here until it's saved.
    if (useStore.getState().saveError) setFailed(true);
    else close();
  };
  return (
    <Sheet open onClose={close} keep title="Instructions" className="flex max-h-[85vh] w-[600px] max-w-[calc(100vw-32px)] flex-col">
      <p className="mt-0.5 truncate text-[12px] text-fg-subtle">{task.title}</p>
      <PromptField text={text} onChange={setText} onSave={() => void save()} />
      {failed && saveError && <p role="alert" className="mt-2 text-[12px] break-words text-del">{saveError}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" onClick={() => void save()}>
          Save <span className="opacity-70">⌘↵</span>
        </Button>
      </div>
    </Sheet>
  );
}

/** A part of its own because the dialog's content comes after the dialog: only then is there something to focus. */
function PromptField({ text, onChange, onSave }: { text: string; onChange: (text: string) => void; onSave: () => void }) {
  const [before] = useState(text);
  const box = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={box}
      tabIndex={-1}
      // Once the field is left. In it, the field has seen it already.
      onKeyDown={(e) => e.key === "Enter" && e.metaKey && !e.defaultPrevented && onSave()}
      className="mt-3 flex h-80 min-h-24 flex-col outline-none"
    >
      <MarkdownField
        label="Instructions"
        value={text}
        placeholder="How should an agent do this routine?"
        focus
        // With something changed, Esc leaves the field, and only then closes the dialog.
        editing={(now) => now.trim() !== before.trim()}
        onChange={onChange}
        onSubmit={onSave}
        onCancel={() => box.current!.focus()}
        className="min-h-0 flex-1 rounded-md border border-border bg-bg-inset px-3 py-2.5 text-[13px] leading-5 text-fg-muted focus-within:border-accent"
      />
    </div>
  );
}
