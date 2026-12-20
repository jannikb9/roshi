import * as Popover from "@radix-ui/react-popover";
import { ChevronRight, CirclePause, History, Keyboard, ListOrdered, ListTodo, Minus, Pause, Play, Plus, SquareTerminal } from "lucide-react";
import { cn, plural } from "../lib/utils";
import { focusedSpace, hasAgents, openCount, useStore } from "../store";
import { CheckBox, IconButton, Tooltip, TooltipLine } from "./ui";

/** Where you are on the board, what's shown, and how full it is. */
export function TopBar() {
  const s = useStore();
  const spaceId = focusedSpace(s);
  const space = s.spaces.find((sp) => sp.id === spaceId);
  const area = s.focus.type === "item";
  const unread = s.items.filter((i) => i.unread && i.state === "open").length;

  return (
    <header data-tauri-drag-region className="flex h-13 shrink-0 items-center gap-3 border-b border-border-subtle bg-bg px-4">
      <nav className="flex min-w-0 items-center gap-1 text-[13px]">
        <button type="button" onClick={s.focusBoard} className={cn("rounded-md px-1.5 py-0.5 font-semibold hover:bg-bg-hover", space ? "text-fg-subtle" : "text-fg")}>
          Board
        </button>
        {space && (
          <>
            <ChevronRight className="size-3.5 shrink-0 text-fg-faint" />
            <button
              type="button"
              onClick={() => s.focusSpace(space.id)}
              className={cn("truncate rounded-md px-1.5 py-0.5 font-semibold hover:bg-bg-hover", area ? "text-fg-subtle" : "text-fg")}
            >
              {space.name}
            </button>
          </>
        )}
      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">
        {unread > 0 && (
          <Tooltip label={<TooltipLine shortcut="N">Go to the next new one</TooltipLine>}>
            <button type="button" onClick={s.nextUnread} className="flex h-6 items-center gap-1.5 rounded-full bg-news-soft px-2 text-[12px] font-medium text-news">
              <span className="size-1.5 rounded-full bg-news" />
              {unread} new
            </button>
          </Tooltip>
        )}

        {/* What agents reported, and what controls them: there are none in the app yet. */}
        {hasAgents && <AgentControls />}
        <IconButton label="Due tasks" shortcut="U" className="size-7" onClick={() => s.set({ dueOpen: true })}>
          <ListOrdered className="size-4" />
        </IconButton>
        <IconButton label="Action items" shortcut="A" className="size-7" onClick={() => s.set({ actionList: { id: null } })}>
          <ListTodo className="size-4" />
        </IconButton>
        <IconButton label="Run history" shortcut="H" className="size-7" onClick={() => s.set({ history: { taskId: null } })}>
          <History className="size-4" />
        </IconButton>
        <IconButton label="Keyboard shortcuts" shortcut="?" className="size-7" onClick={() => s.set({ shortcutsOpen: true })}>
          <Keyboard className="size-4" />
        </IconButton>
      </div>
    </header>
  );
}

function AgentControls() {
  const s = useStore();
  return (
    <>
      <div className="flex h-7 items-center rounded-md border border-border p-0.5 text-[12px] font-medium">
        {(
          [
            ["all", "All", null],
            ["problem", "Problems", "P"],
            ["finding", "Findings", "F"],
          ] as const
        ).map(([value, label, key]) => (
          <Tooltip key={value} label={key ? <TooltipLine shortcut={key}>Only {label.toLowerCase()}</TooltipLine> : "Problems and findings"}>
            <button
              type="button"
              aria-pressed={s.filter === value}
              onClick={() => s.set({ filter: value })}
              className="h-full rounded-[5px] px-2 text-fg-subtle transition-colors hover:text-fg aria-pressed:bg-bg-active aria-pressed:text-fg"
            >
              {label}
            </button>
          </Tooltip>
        ))}
      </div>
      <Tooltip label={<TooltipLine shortcut="R">Show what you resolved or dismissed</TooltipLine>}>
        <button type="button" role="checkbox" aria-checked={s.showResolved} onClick={() => s.set({ showResolved: !s.showResolved })} className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12px] text-fg-subtle hover:text-fg">
          <CheckBox checked={s.showResolved} />
          Resolved
        </button>
      </Tooltip>

      <span className="h-5 w-px bg-border" />
      <Budget />
      <IconButton label={s.paused ? "Resume agents" : "Pause agents"} className="size-7" aria-pressed={s.paused} onClick={() => s.set({ paused: !s.paused })}>
        {s.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
      </IconButton>
      <IconButton label="Agent log" shortcut="L" className="size-7" aria-pressed={s.logOpen} onClick={() => s.set({ logOpen: !s.logOpen })}>
        <SquareTerminal className="size-4" />
      </IconButton>
    </>
  );
}

/**
 * How full the board is: unresolved problems and findings against the limit. At the limit, agents
 * finish the task they're on and take no new one, so the board can't outgrow what you can read.
 */
function Budget() {
  const items = useStore((s) => s.items);
  const tasks = useStore((s) => s.tasks);
  const spaces = useStore((s) => s.spaces);
  const areas = useStore((s) => s.areas);
  const limit = useStore((s) => s.limit);
  const paused = useStore((s) => s.paused);
  const setLimit = useStore((s) => s.setLimit);
  const open = openCount(items);
  const full = open >= limit;
  const queued = tasks.filter((t) => t.status === "queued").length;
  const running = tasks.filter((t) => t.status === "running").length;
  const status = paused ? "Agents paused" : full && queued ? `${plural(queued, "task")} held` : running ? `${running} running · ${queued} waiting` : queued ? `${queued} waiting` : "All tasks done";

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="flex h-7 items-center gap-2.5 rounded-md border border-border px-2 text-[12px] transition-colors hover:border-border-strong hover:bg-bg-hover">
          <span className="flex items-center gap-1.5">
            {full && <CirclePause className="size-3.5 text-warn" />}
            <span className={cn("tabular font-semibold", full ? "text-warn" : "text-fg")}>
              {open}
              <span className="font-normal text-fg-subtle">/{limit}</span>
            </span>
            <span className="text-fg-subtle max-lg:hidden">unresolved</span>
          </span>
          <Blocks open={open} limit={limit} />
          <span className={cn("max-xl:hidden", full && queued ? "text-warn" : "text-fg-subtle")}>{status}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-40 w-80 rounded-lg border border-border bg-bg-raised p-4 text-[12px] shadow-xl shadow-black/30">
          <div className="text-[13px] font-semibold text-fg">Unresolved limit</div>
          <p className="mt-1 text-fg-subtle">
            Agents take a new task only while fewer than {limit} problems and findings are unresolved. A running task finishes, so the count can pass the limit by what it still reports.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <div className="flex h-8 items-center rounded-md border border-border">
              <button type="button" aria-label="Lower the limit" onClick={() => setLimit(limit - 1)} className="grid h-full w-8 place-items-center text-fg-subtle hover:text-fg">
                <Minus className="size-3.5" />
              </button>
              <span className="tabular w-8 text-center text-[14px] font-semibold text-fg">{limit}</span>
              <button type="button" aria-label="Raise the limit" onClick={() => setLimit(limit + 1)} className="grid h-full w-8 place-items-center text-fg-subtle hover:text-fg">
                <Plus className="size-3.5" />
              </button>
            </div>
            <span className={cn(full ? "text-warn" : "text-fg-subtle")}>{full ? `Full: ${open} unresolved` : `Room for ${limit - open} more`}</span>
          </div>
          <div className="mt-4 border-t border-border-subtle pt-3">
            {spaces.map((space) => {
              const mine = items.filter((i) => i.state === "open" && areas.find((a) => a.id === i.areaId)?.spaceId === space.id);
              const problems = mine.filter((i) => i.kind === "problem").length;
              return (
                <div key={space.id} className="flex h-6 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-fg-muted">{space.name}</span>
                  <span className="flex gap-px">
                    {mine.map((i) => (
                      <span key={i.id} className={cn("h-2.5 w-1.5 rounded-[1.5px]", i.kind === "problem" ? "bg-del" : "bg-merged")} />
                    ))}
                  </span>
                  <span className="tabular w-24 text-right text-fg-subtle">
                    {problems} P · {mine.length - problems} F
                  </span>
                </div>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** One block per place on the board, as Piccolo draws a diff's size. */
function Blocks({ open, limit }: { open: number; limit: number }) {
  const full = open >= limit;
  if (limit > 24) {
    return (
      <span className="h-1.5 w-24 overflow-hidden rounded-full bg-bg-active" aria-hidden>
        <span className={cn("block h-full", full ? "bg-warn" : "bg-fg-subtle")} style={{ width: `${Math.min(100, (open / limit) * 100)}%` }} />
      </span>
    );
  }
  return (
    <span className="flex gap-px" aria-hidden>
      {Array.from({ length: Math.max(limit, open) }, (_, i) => (
        <span key={i} className={cn("h-2.5 w-1.5 rounded-[1.5px]", i < open ? (full ? "bg-warn" : "bg-fg-subtle") : "bg-border", i >= limit && "opacity-60")} />
      ))}
    </span>
  );
}
