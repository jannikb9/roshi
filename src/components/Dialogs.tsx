import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { hasAgents, useStore } from "../store";
import type { Task } from "../types";
import { Markdown } from "./Markdown";
import { Button, Kbd } from "./ui";

/** Whether something is being written in place: then Esc only ends that. */
const isWriting = () => !!document.activeElement?.matches("[data-editing]");

export function Sheet({ open, onClose, keep, title, children, className }: { open: boolean; onClose: () => void; /** Clicking beside it doesn't close it. */ keep?: boolean; title: string; children: ReactNode; className?: string }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} onInteractOutside={(e) => keep && e.preventDefault()} onEscapeKeyDown={(e) => isWriting() && e.preventDefault()} className={cn("fixed top-1/2 left-1/2 z-50 outline-none -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-bg-raised p-5 shadow-2xl shadow-black/40", className)}>
          <Dialog.Title className="text-[14px] font-semibold text-fg">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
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
    [["S"], "New problem space"],
  ],
];

const move: [string[], string][] = [
  [["W"], "Workspaces"],
  [["B"], "Board"],
  [["Q"], "Queue"],
  [["T"], "Tasks"],
  [["]", "["], "Next or previous problem space"],
  [["1", "…", "9"], "Go to a problem space"],
  [["0"], "All problem spaces"],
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

/** Where a task's agent prompt is written. Its Markdown shows formatted until you click into it, as a description's does. */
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
    <Sheet open onClose={close} keep title="Agent prompt" className="flex max-h-[85vh] w-[600px] max-w-[calc(100vw-32px)] flex-col">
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

const promptBox = "selectable min-h-0 flex-1 rounded-md border border-border bg-bg-inset px-3 py-2.5 text-[13px] leading-5 outline-none focus:border-accent";

/** A part of its own because the dialog's content comes after the dialog: only then is there something to focus. */
function PromptField({ text, onChange, onSave }: { text: string; onChange: (text: string) => void; onSave: () => void }) {
  const [writing, setWriting] = useState(!text);
  const field = useRef<HTMLTextAreaElement>(null);
  const shown = useRef<HTMLDivElement>(null);
  /** How far it was scrolled when writing started, to go on from there. */
  const scrolled = useRef(0);
  useEffect(() => {
    if (writing) {
      const el = field.current!;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollTop = scrolled.current;
    } else if (document.activeElement === document.body) {
      shown.current!.focus({ preventScroll: true });
    }
  }, [writing]);
  const write = () => {
    scrolled.current = shown.current!.scrollTop;
    setWriting(true);
  };
  /** Nothing to show formatted: then it stays a field. */
  const stopWriting = () => text.trim() && setWriting(false);
  return (
    <div
      className="mt-3 flex h-80 min-h-24 flex-col"
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !e.metaKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        onSave();
      }}
    >
      {writing ? (
        <textarea
          ref={field}
          // With something written, Esc shows it formatted, and only then closes the dialog.
          data-editing={text.trim() ? true : undefined}
          aria-label="Agent prompt"
          value={text}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => {
            // Still the active one: it's the window that was left, and writing goes on after.
            if (document.activeElement !== e.currentTarget) stopWriting();
          }}
          onKeyDown={(e) => e.key === "Escape" && !e.nativeEvent.isComposing && stopWriting()}
          placeholder="How should an agent do this routine?"
          className={cn(promptBox, "resize-none text-fg placeholder:text-fg-faint")}
        />
      ) : (
        <div
          ref={shown}
          role="button"
          tabIndex={0}
          aria-label="Edit agent prompt"
          onClick={write}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.metaKey) return;
            e.preventDefault();
            write();
          }}
          className={cn(promptBox, "cursor-text overflow-y-auto text-fg-muted")}
        >
          <Markdown text={text} />
        </div>
      )}
    </div>
  );
}
