import { SkipForward } from "lucide-react";
import { cn } from "../lib/utils";

/** As many layers as fit in a line of a card and can still be told apart. */
const MOST = 4;
/** How far each layer is below the one above it. */
const STEP = 2.5;

/** A routine's place in the queue, from 1, as a stack of that many layers. The next one has an icon of its own, and further back it's one layer with dots below it, for many. */
export function QueueIcon({ place, className }: { place: number; className?: string }) {
  if (place === 1) return <SkipForward aria-hidden className={cn("size-3.5 shrink-0", className)} />;
  const many = place > MOST;
  const height = 8 + ((many ? MOST : place) - 1) * STEP;
  return (
    <svg aria-hidden width={14} height={height} viewBox={`0 0 14 ${height}`} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" className={cn("shrink-0", className)}>
      <path d="M7 .75 13.25 4 7 7.25 .75 4Z" />
      {many
        ? [3, 7, 11].map((x) => <circle key={x} cx={x} cy={12} r={1} fill="currentColor" stroke="none" />)
        : Array.from({ length: place - 1 }, (_, i) => <path key={i} d={`M.75 ${4 + (i + 1) * STEP} 7 ${7.25 + (i + 1) * STEP} 13.25 ${4 + (i + 1) * STEP}`} />)}
    </svg>
  );
}
