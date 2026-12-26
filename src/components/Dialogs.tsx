import * as Dialog from "@radix-ui/react-dialog";
import { useState, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { hasAgents, useStore } from "../store";
import type { Task } from "../types";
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
    [["T"], "New task"],
    [["G"], "New group"],
    [["S"], "New problem space"],
  ],
];

const move: [string[], string][] = [
  [["B"], "Board"],
  [["U"], "Due tasks"],
  [["A"], "Action items"],
  [["]", "["], "Next or previous problem space"],
  [["1", "…", "9"], "Go to a problem space"],
  [["0"], "All problem spaces"],
  [["Esc"], "Step out"],
  [["H"], "Run history"],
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

/** The one place where a task's agent prompt is shown. */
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
      <textarea
        aria-label="Agent prompt"
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !e.metaKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void save();
        }}
        placeholder="How should an agent do this task?"
        className="selectable mt-3 h-80 min-h-24 resize-none rounded-md border border-border bg-bg-inset px-3 py-2.5 text-[13px] leading-5 text-fg outline-none placeholder:text-fg-faint focus:border-accent"
      />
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
