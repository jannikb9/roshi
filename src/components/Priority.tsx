import { ChevronDown } from "lucide-react";
import { cn } from "../lib/utils";
import type { Priority } from "../types";

/** Linear's priorities, in the order it lists them. */
const priorities: [Priority, string][] = [
  [0, "No priority"],
  [1, "Urgent"],
  [2, "High"],
  [3, "Medium"],
  [4, "Low"],
];

/** Sorts the most urgent first. Without a priority comes after low, as in Linear. */
export const byPriority = (a: { priority: Priority }, b: { priority: Priority }) => (a.priority || 5) - (b.priority || 5);

/** As Linear draws them: a mark for urgent, else one to three bars, and dashes for none. */
export function PriorityIcon({ priority, className }: { priority: Priority; className?: string }) {
  const label = priorities.find(([p]) => p === priority)![1];
  return (
    <svg viewBox="0 0 16 16" role="img" aria-label={label} className={cn("size-3.5 shrink-0", priority === 1 ? "text-news" : "text-fg-subtle", className)} fill="currentColor">
      {priority === 1 ? (
        <path fillRule="evenodd" d="M3 1h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2Zm4 3v5h2V4H7Zm0 6.5v2h2v-2H7Z" />
      ) : (
        [0, 1, 2].map((bar) =>
          priority === 0 ? (
            <rect key={bar} x={1.5 + bar * 5} y="7" width="3" height="2" rx="0.5" />
          ) : (
            <rect key={bar} x={1.5 + bar * 5} y={9 - bar * 3.5} width="3" height={5 + bar * 3.5} rx="1" opacity={bar < 5 - priority ? 1 : 0.35} />
          ),
        )
      )}
    </svg>
  );
}

/** The more urgent, the more it stands out. */
const tagLook: Record<Priority, string> = {
  1: "bg-bad-soft text-del",
  2: "bg-news-soft text-news",
  3: "bg-bg-active text-fg",
  4: "bg-bg-active text-fg-subtle",
  0: "border border-border text-fg-subtle",
};

/** A priority in words, for where you decide by it. */
export function PriorityTag({ priority }: { priority: Priority }) {
  return (
    <span className={cn("flex h-5 w-fit items-center gap-1.5 rounded-full px-2 text-[11.5px] font-semibold", tagLook[priority])}>
      <span aria-hidden className="contents">
        <PriorityIcon priority={priority} className="size-3 text-current!" />
      </span>
      {priorities.find(([p]) => p === priority)![1]}
    </span>
  );
}

/** Picks a priority. The icons lie over the system's own select, which can't have any. */
export function PrioritySelect({ value, onChange }: { value: Priority; onChange: (priority: Priority) => void }) {
  return (
    <div className="relative mt-3 w-fit">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2 grid place-items-center">
        <PriorityIcon priority={value} />
      </span>
      <select
        aria-label="Priority"
        value={value}
        onChange={(e) => onChange(Number(e.target.value) as Priority)}
        className="h-7 appearance-none rounded-md border border-border bg-bg pr-7 pl-7.5 text-[12px] text-fg-muted hover:border-border-strong hover:text-fg"
      >
        {priorities.map(([priority, label]) => (
          <option key={priority} value={priority}>
            {label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute inset-y-0 right-2 my-auto size-3.5 text-fg-subtle" />
    </div>
  );
}
