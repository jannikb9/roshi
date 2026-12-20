import { clsx, type ClassValue } from "clsx";

export const cn = (...inputs: ClassValue[]) => clsx(inputs);

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** Where a run is: in progress, expired before it was handed in, done and to review, or reviewed. */
export type RunState = "running" | "expired" | "review" | "reviewed";

export function runState(run: { startedAt: number; completedAt: number | null; reviewedAt: number | null }, expiryMinutes: number, now = Date.now()): RunState {
  if (run.completedAt === null) return now - run.startedAt > expiryMinutes * 60_000 ? "expired" : "running";
  return run.reviewedAt === null ? "review" : "reviewed";
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
