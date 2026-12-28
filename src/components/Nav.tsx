import { Keyboard, LayoutDashboard, ListOrdered, ListTodo, SlidersHorizontal } from "lucide-react";
import { cn, runState } from "../lib/utils";
import { focusedSpace, sourceOf, useStore } from "../store";
import type { View } from "../types";
import { IconButton, Tooltip, TooltipLine } from "./ui";
import { SpaceDot } from "./ViewHeader";

/** The three places to work in, each with what waits for you there. */
export function Nav() {
  const view = useStore((s) => s.view);
  const showBoard = useStore((s) => s.showBoard);
  const showDue = useStore((s) => s.showDue);
  const showActions = useStore((s) => s.showActions);
  const toReview = useStore((s) => s.runs.filter((r) => runState(r, s.settings.runExpiryMinutes) === "review").length);
  const due = useStore((s) => (s.due && !("error" in s.due) ? s.due.tasks.length + s.due.scheduled.filter((t) => t.due).length : 0));
  const toDo = useStore((s) => s.actionItems.filter((item) => !item.doneAt).length);
  const views: [View, string, string, typeof ListTodo, () => void, number][] = [
    ["board", "Board", "B", LayoutDashboard, showBoard, 0],
    ["due", "Queue", "Q", ListOrdered, () => showDue(), toReview ? 0 : due],
    ["actions", "Tasks", "T", ListTodo, () => showActions(), toDo],
  ];
  return (
    <nav aria-label="Views" className="flex flex-col gap-0.5 px-2.5 pb-3">
      {views.map(([id, label, shortcut, Icon, show, count]) => (
        <Tooltip key={id} side="right" label={<TooltipLine shortcut={shortcut}>{label}</TooltipLine>}>
          <button
            type="button"
            aria-current={view === id ? "page" : undefined}
            onClick={show}
            className={cn("flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px]", view === id ? "bg-bg-active font-semibold text-fg" : "font-medium text-fg-muted hover:bg-bg-hover hover:text-fg")}
          >
            <Icon className="size-4 shrink-0" />
            <span className="flex-1">{label}</span>
            {id === "due" && toReview > 0 && <span className="tabular rounded-full bg-accent-soft px-2 text-[11.5px] leading-[18px] font-medium text-accent">{toReview} to review</span>}
            {count > 0 && <span className="tabular text-[12px] font-normal text-fg-subtle">{count}</span>}
          </button>
        </Tooltip>
      ))}
    </nav>
  );
}

/** Which problem space the due tasks or the action items are narrowed to, with how many each has. */
export function Scopes({ view }: { view: Exclude<View, "board"> }) {
  const s = useStore();
  const inFocus = focusedSpace(s);
  // The problem space of each thing listed: `null` for an action item from none.
  const listed: (string | null)[] =
    view === "actions"
      ? s.actionItems.filter((item) => !item.doneAt).map((item) => sourceOf(s, item)?.task.spaceId ?? null)
      : [
          ...s.runs.filter((r) => ["running", "review"].includes(runState(r, s.settings.runExpiryMinutes))).map((r) => r.taskId),
          ...(s.due && !("error" in s.due) ? [...s.due.scheduled, ...s.due.tasks].map((t) => t.taskId) : []),
        ].map((id) => s.tasks.find((t) => t.id === id)?.spaceId ?? null);
  const row = (key: string, name: string, color: string | undefined, on: boolean, count: number, pick: () => void) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={pick}
      className={cn("flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left font-medium", on ? "bg-bg-active text-fg" : "text-fg-muted hover:bg-bg-hover hover:text-fg")}
    >
      <span className="grid w-4 shrink-0 place-items-center">
        <SpaceDot color={color} />
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="tabular text-[12px] font-normal text-fg-subtle">{count}</span>
    </button>
  );
  const none = listed.filter((id) => id === null).length;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto border-t border-border px-2.5 py-2">
      <h2 className="px-2.5 py-1.5 text-[11.5px] text-fg-subtle">Problem spaces</h2>
      {row("all", "All", undefined, !inFocus && !s.handWritten, listed.length, s.focusBoard)}
      {s.spaces.map((space) => row(space.id, space.name, space.color, inFocus === space.id, listed.filter((id) => id === space.id).length, () => s.focusSpace(space.id)))}
      {view === "actions" && (none > 0 || s.handWritten) && row("none", "No problem space", undefined, s.handWritten, none, s.showHandWritten)}
    </div>
  );
}

/** What's about the app rather than the work. */
export function SidebarFoot() {
  const set = useStore((s) => s.set);
  return (
    <div className="flex items-center gap-1 border-t border-border px-2.5 py-2">
      <button type="button" onClick={() => set({ settingsOf: "general" })} className="flex h-7 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-left text-[12.5px] text-fg-subtle hover:bg-bg-hover hover:text-fg">
        <SlidersHorizontal className="size-3.5" /> Settings
      </button>
      <IconButton label="Keyboard shortcuts" shortcut="?" className="size-7" onClick={() => set({ shortcutsOpen: true })}>
        <Keyboard className="size-4" />
      </IconButton>
    </div>
  );
}
