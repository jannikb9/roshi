import { CircleCheck, EyeOff, Lightbulb, OctagonAlert } from "lucide-react";
import { cn, timeAgo } from "../lib/utils";
import { useStore } from "../store";
import type { Item, Severity } from "../types";

export const severityLabel: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low" };

/** A problem's edge and label take its severity's colour. */
export const severityTone: Record<Severity, { bar: string; text: string }> = {
  high: { bar: "bg-del", text: "text-del" },
  medium: { bar: "bg-warn", text: "text-warn" },
  low: { bar: "bg-border-strong", text: "text-fg-subtle" },
};

/**
 * One card on the board. The two kinds are told apart by shape before anything is read: a problem
 * is a solid card with a severity edge and how often it was hit, a finding is a tinted note led
 * by its number.
 */
export function Card({ item }: { item: Item }) {
  const focused = useStore((s) => s.focus.type === "item" && s.focus.id === item.id);
  const focusItem = useStore((s) => s.focusItem);
  const now = useStore((s) => s.now);
  const settled = item.state !== "open";
  // Only what arrived while the board is open grows in.
  const arrived = now - item.at < 4000;

  return (
    <button
      type="button"
      id={`item-${item.id}`}
      data-card
      onClick={() => focusItem(item.id)}
      className={cn(
        "relative block w-full overflow-hidden rounded-lg border text-left transition-[border-color,box-shadow,opacity]",
        item.kind === "problem" ? "bg-bg" : "bg-merged-soft",
        focused
          ? "border-accent shadow-[0_0_0_3px_var(--ring)]"
          : item.kind === "problem"
            ? "border-border hover:border-border-strong"
            : "border-transparent hover:border-merged/50",
        settled && "opacity-50",
        arrived && "animate-arrive",
      )}
    >
      {item.kind === "problem" ? <Problem item={item} /> : <Finding item={item} />}
      <div className="flex items-center gap-1.5 px-3 pb-2.5 text-[11px] text-fg-faint">
        <span className="tabular">#{item.id.slice(1)}</span>
        <span>·</span>
        <span>{timeAgo(item.at, now)}</span>
        {item.thread.length > 0 && (
          <>
            <span>·</span>
            <span>{item.thread.length} in thread</span>
          </>
        )}
        <span className="ml-auto flex items-center gap-1">
          {item.state === "resolved" && (
            <>
              <CircleCheck className="size-3 text-add" /> Resolved
            </>
          )}
          {item.state === "dismissed" && (
            <>
              <EyeOff className="size-3" /> Dismissed
            </>
          )}
          {item.unread && <span className="size-2 rounded-full bg-news" aria-label="New" />}
        </span>
      </div>
    </button>
  );
}

function Problem({ item }: { item: Item }) {
  const tone = severityTone[item.severity ?? "low"];
  return (
    <>
      <span className={cn("absolute inset-y-0 left-0 w-[3px]", tone.bar)} />
      <div className="px-3 pt-2.5 pb-2">
        <div className={cn("flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase", tone.text)}>
          <OctagonAlert className="size-3.5" />
          Problem
          <span className="ml-auto font-medium tracking-normal normal-case">{severityLabel[item.severity ?? "low"]}</span>
        </div>
        <div className="mt-1.5 text-[13px] leading-[18px] font-semibold text-fg">{item.title}</div>
        {item.of && (
          <div className="mt-2 flex items-center gap-2 text-[12px] text-fg-subtle">
            <Share seen={item.seen} of={item.of} className={tone.bar} />
            <span className="tabular">
              <span className="font-medium text-fg-muted">{item.seen}</span> {item.of}
            </span>
          </div>
        )}
      </div>
    </>
  );
}

function Finding({ item }: { item: Item }) {
  return (
    <div className="px-3 pt-2.5 pb-2">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-merged uppercase">
        <Lightbulb className="size-3.5" />
        Finding
      </div>
      {item.stat && (
        <div className="mt-2">
          <div className="tabular font-mono text-[22px] leading-none font-semibold text-fg">{item.stat.value}</div>
          <div className="mt-1 text-[11px] text-fg-subtle">{item.stat.label}</div>
        </div>
      )}
      <div className="mt-2 text-[13px] leading-[18px] text-fg-muted">{item.title}</div>
    </div>
  );
}

/** How much of the sample hit the problem: "9 of 31 sessions" as a bar. */
function Share({ seen, of, className }: { seen: number; of: string; className: string }) {
  const total = Number(of.match(/\d+/)?.[0] ?? seen);
  return (
    <span className="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-bg-active" aria-hidden>
      <span className={cn("block h-full rounded-full", className)} style={{ width: `${Math.min(100, (seen / total) * 100)}%` }} />
    </span>
  );
}
