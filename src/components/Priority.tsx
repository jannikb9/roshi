import { cn } from "../lib/utils";
import type { Priority } from "../types";

/** Linear's priorities, in the order it lists them. */
export const priorities: [Priority, string][] = [
  [0, "No priority"],
  [1, "Urgent"],
  [2, "High"],
  [3, "Medium"],
  [4, "Low"],
];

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
