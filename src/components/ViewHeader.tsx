import { X } from "lucide-react";
import type { ReactNode } from "react";
import { focusedSpace, useStore } from "../store";
import type { Task } from "../types";

/** The top of a view that lists things: what it is, and the problem space it's narrowed to. */
export function ViewHeader({ title, children }: { title: string; children: ReactNode }) {
  const space = useStore((s) => s.spaces.find((sp) => sp.id === focusedSpace(s)));
  const handWritten = useStore((s) => s.handWritten);
  const showAll = useStore((s) => s.focusBoard);
  const only = space?.name ?? (handWritten ? "No problem space" : null);
  return (
    <header data-tauri-drag-region className="flex h-13 shrink-0 items-center gap-3 border-b border-border-subtle px-5">
      <h1 className="shrink-0 text-[14px] font-semibold text-fg">{title}</h1>
      {only && (
        <button
          type="button"
          aria-label={`Only ${only}. Show all problem spaces`}
          onClick={showAll}
          className="flex h-6 min-w-0 items-center gap-1.5 rounded-full border border-border px-2 text-[12px] text-fg-muted hover:border-border-strong hover:bg-bg-hover"
        >
          <SpaceDot color={space?.color} />
          <span className="truncate">{only}</span>
          <X className="size-3 shrink-0 text-fg-subtle" />
        </button>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">{children}</div>
    </header>
  );
}

/** A problem space's color, or an outline for none. */
export function SpaceDot({ color, className = "size-2" }: { color?: string; className?: string }) {
  return <span aria-hidden data-look={color} className={`${className} shrink-0 rounded-[3px] ${color ? "bg-look" : "border border-border-strong"}`} />;
}

/** The problem space and group a task is in. */
export function TaskPlace({ task }: { task: Task }) {
  const space = useStore((s) => s.spaces.find((sp) => sp.id === task.spaceId));
  const area = useStore((s) => s.areas.find((a) => a.id === task.areaId));
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-fg-subtle">
      <SpaceDot color={space?.color} className="size-[7px]" />
      <span className="truncate">{[space?.name, area?.name].filter(Boolean).join(" · ")}</span>
    </span>
  );
}

export const listTitle = "px-2.5 pt-1.5 pb-2 text-[13px] font-semibold text-fg";
