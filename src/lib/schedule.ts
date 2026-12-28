/** Routines with times of their own: what a schedule says, in words, and when it comes. */
import type { Schedule } from "../types";

/** From Monday, which is 1, to Sunday, which is 7. */
export const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Sundays at 09:00", "Every day at 08:00 and 18:00", "Mon, Thu at 09:00". */
export function scheduleText({ days, times }: Schedule): string {
  const set = days.join("");
  const on =
    set === "1234567" ? "Every day" : set === "12345" ? "Weekdays" : set === "67" ? "Weekends" : days.length === 1 ? `${dayNames[days[0] - 1]}s` : days.map((d) => dayNames[d - 1].slice(0, 3)).join(", ");
  const at = times.length > 1 ? `${times.slice(0, -1).join(", ")} and ${times[times.length - 1]}` : times[0];
  return `${on} at ${at}`;
}

/** "today at 18:00", "tomorrow at 09:00", "Sun, 3 Jan at 09:00". */
export function dayAndTime(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  // Rounded, as the days when clocks change are an hour longer or shorter.
  const days = Math.round((midnight(at) - midnight(new Date(now))) / 86_400_000);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  return `${day} at ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

/** Its latest time up to `now` and its first after it, for the sample: the app gets them from schedule.rs. */
export function timesAround({ days, times }: Schedule, now: number): { last: number; next: number } {
  const all: number[] = [];
  for (let offset = -7; offset <= 7; offset++) {
    const day = new Date(now);
    day.setDate(day.getDate() + offset);
    if (!days.includes(day.getDay() || 7)) continue;
    for (const time of times) {
      const [hour, minute] = time.split(":").map(Number);
      all.push(new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime());
    }
  }
  return { last: Math.max(...all.filter((at) => at <= now)), next: Math.min(...all.filter((at) => at > now)) };
}
