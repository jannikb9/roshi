import { ChevronRight, EyeOff } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import type { Color } from "../looks";
import { useStore } from "../store";
import { Tooltip } from "./ui";
import { Ghost, useDrag } from "./useDrag";

/** Where a section goes when it's dropped: before another, or with `null` after all of them. */
export interface SectionSlot {
  before: string | null;
}

/**
 * One of the sidebar's sections, as in Piccolo: a band under a line, with its name, and its
 * count at the far end, where pointing at the header puts the button that hides the section. A
 * hidden one isn't shown at all until the Sections menu shows it again. One with nothing in it
 * stays folded, as there's nothing to open it for. Dragging its name moves it.
 */
export function Section({
  id,
  title,
  color,
  count,
  empty,
  unread,
  active,
  collapsed,
  onToggle,
  actions,
  drag,
  dropBefore,
  children,
}: {
  /** What the store's `hiddenSections` knows it by. */
  id: string;
  title: string;
  /** Its problem space's on the board. */
  color: Color;
  count: number;
  empty: boolean;
  unread: boolean;
  /** The one in focus on the board. */
  active?: boolean;
  collapsed: boolean;
  onToggle: () => void;
  /** Buttons that show with the one that hides the section. */
  actions?: ReactNode;
  drag: Parameters<typeof useDrag<SectionSlot>>[0];
  /** Whether what's being dragged goes before it. */
  dropBefore: boolean;
  children: ReactNode;
}) {
  const hidden = useStore((s) => !!s.hiddenSections[id]);
  const toggleSection = useStore((s) => s.toggleSection);
  const { ghost, handlers, endsDrag } = useDrag<SectionSlot>(drag);
  if (hidden) return null;
  const folded = collapsed || empty;
  const name = "flex items-center gap-1.5 text-left text-[11px] font-semibold tracking-[0.06em] uppercase";
  const label = (
    <>
      <span data-look={color} className="size-2 shrink-0 rounded-[3px] bg-look" />
      <span className="truncate">{title}</span>
    </>
  );
  return (
    <section data-space={id} className={cn("relative border-t border-border", ghost && "opacity-40")} data-collapsed={folded || undefined}>
      {dropBefore && <SectionLine className="-top-[1.5px]" />}
      <div className="group/section flex h-[34px] items-center gap-2 px-1">
        <button
          type="button"
          {...handlers}
          onClick={(e) => endsDrag(e) || empty || onToggle()}
          aria-disabled={empty}
          aria-expanded={!folded}
          aria-roledescription="draggable"
          className={cn(
            name,
            "h-full min-w-0 flex-1",
            empty ? "text-fg-subtle" : active ? "text-fg" : "text-fg-muted hover:text-fg",
          )}
        >
          <ChevronRight size={12} className={cn("-ml-0.5 shrink-0 text-fg-subtle transition-transform", !folded && "rotate-90", empty && "opacity-40")} />
          {label}
          {unread && collapsed && <span className="size-1.5 shrink-0 rounded-full bg-news" />}
        </button>
        <span className="tabular min-w-6 shrink-0 text-right text-[11.5px] text-fg-subtle group-hover/section:hidden">{count}</span>
        <span className="hidden shrink-0 items-center group-hover/section:flex">
          {actions}
          <Tooltip label="Hide section">
            <button
              type="button"
              aria-label={`Hide ${title}`}
              onClick={() => toggleSection(id)}
              className="flex size-6 items-center justify-center rounded text-fg-subtle hover:bg-bg-active hover:text-fg"
            >
              <EyeOff size={13} />
            </button>
          </Tooltip>
        </span>
      </div>
      {!folded && <div className="pb-2">{children}</div>}
      {ghost && (
        <Ghost style={ghost} className={cn(name, "h-[34px] rounded-lg border bg-bg-raised px-3 text-fg")}>
          {label}
        </Ghost>
      )}
    </section>
  );
}

/** Marks where the section that's being dragged goes. */
export function SectionLine({ className }: { className?: string }) {
  return <span aria-hidden className={cn("absolute right-0 left-0 z-10 h-0.5 rounded-full bg-accent", className)} />;
}
