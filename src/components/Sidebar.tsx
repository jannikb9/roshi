import * as Popover from "@radix-ui/react-popover";
import { Bot, CircleCheck, CircleDashed, CirclePause, Clock, LoaderCircle, Plus, Scan, Search, SlidersHorizontal } from "lucide-react";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { focusedSpace, hasAgents, MAX_RUNNING, useStore } from "../store";
import { isTauri } from "../lib/api";
import type { Space, Task } from "../types";
import { CreateMenu, useCreateOnRightClick } from "./CreateMenu";
import { Nav, Scopes, SidebarFoot } from "./Nav";
import { Section, SectionLine, type SectionSlot } from "./Section";
import { WorkspaceMenu } from "./WorkspaceMenu";
import { CheckBox, RunnerIcon, runnerName, GroupIcon, Tooltip, TooltipLine } from "./ui";

/** Drawn in a plain browser only: in the app, macOS puts the real ones here. */
function TrafficLights() {
  return (
    <span className="mr-auto flex gap-2" aria-hidden>
      {["#ff5f57", "#febc2e", "#28c840"].map((color) => (
        <span key={color} className="size-3 rounded-full" style={{ background: color }} />
      ))}
    </span>
  );
}

/**
 * The views, and under them what the one that's open can be narrowed to. For the board that's the
 * tasks, laid out as Piccolo lists pull requests: a section for each problem space, with a
 * filter and the Sections menu above them. Inside a section, tasks are grouped by area. What they
 * found is on the board. Dragging a section by its name puts it somewhere else among them.
 */
export function Sidebar() {
  const view = useStore((s) => s.view);
  const spaces = useStore((s) => s.spaces);
  const tasks = useStore((s) => s.tasks);
  const createSpace = useStore((s) => s.createSpace);
  const rightClick = useCreateOnRightClick();
  const moveSpace = useStore((s) => s.moveSpace);
  const [filter, setFilter] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<SectionSlot | null>(null);
  /** Where a section goes at a point: past the middle of another, it goes after that one. */
  const slotAt = (x: number, y: number, id: string): SectionSlot | null => {
    const box = list.current!.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
    const sections = [...list.current!.querySelectorAll<HTMLElement>("[data-space]")];
    const index = sections.findIndex((el) => {
      const { top, height } = el.getBoundingClientRect();
      return y < top + height / 2;
    });
    const before = sections[index]?.dataset.space ?? null;
    const next = sections[sections.findIndex((el) => el.dataset.space === id) + 1]?.dataset.space ?? null;
    return before === id || before === next ? null : { before };
  };
  const running = tasks.filter((t) => t.status === "running");

  return (
    <aside className="sidebar-surface flex h-full w-[272px] shrink-0 flex-col border-r border-border-subtle">
      <div data-tauri-drag-region className="flex h-13 shrink-0 items-center justify-end gap-1 px-3">
        {!isTauri && <TrafficLights />}
        <CreateMenu />
      </div>
      <WorkspaceMenu />
      <Nav />
      {view !== "board" ? (
        <Scopes view={view} />
      ) : (
        <>
          <div className="flex items-center gap-1.5 border-t border-border px-3 py-2.5">
            <label className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border border-border-subtle bg-bg px-2 text-fg-subtle focus-within:border-accent">
              <Search size={13} />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setFilter("")}
                placeholder="Filter"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-fg-faint"
              />
            </label>
            <SectionsMenu />
          </div>
          {/* Always scrolling keeps the room for the scrollbar, matched on the left, so rows stay as wide. */}
          <div ref={list} onContextMenu={rightClick.onContextMenu} className="relative min-h-0 flex-1 overflow-y-scroll pb-4 pl-2.5">
            {spaces.map((space, index) => (
              <SpaceSection
                key={space.id}
                space={space}
                index={index}
                filter={filter.trim().toLowerCase()}
                drag={{ at: (x, y) => slotAt(x, y, space.id), show: setSlot, drop: ({ before }) => void moveSpace(space.id, before) }}
                dropBefore={slot?.before === space.id}
              />
            ))}
            {slot?.before === null && (
              <div className="relative">
                <SectionLine className="-top-px" />
              </div>
            )}
          </div>
          {rightClick.menu}
          {/* Under the list rather than at its end, so it's in view however long the list is. */}
          <div className="border-t border-border p-1.5">
            <button
              type="button"
              onClick={() => void createSpace()}
              className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] text-fg-muted hover:bg-bg-hover hover:text-fg"
            >
              <Plus className="size-3.5 text-fg-subtle" />
              New topic
              <kbd className="ml-auto font-sans text-[11px] text-fg-subtle">S</kbd>
            </button>
          </div>
        </>
      )}
      {/* Who does the work: sessions on the subscription, and Haiku over the API for the simple tasks. */}
      {hasAgents && (
        <div className="border-t border-border px-3.5 py-2.5 text-[11.5px] text-fg-subtle">
          <div className="flex items-center gap-2">
            <RunnerIcon runner="claude" />
            <span className="text-[12.5px] text-fg-muted">Claude Code</span>
            <span className="tabular ml-auto">
              {running.filter((t) => t.runner === "claude").length} of {MAX_RUNNING} sessions
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <RunnerIcon runner="haiku" />
            <span className="text-[12.5px] text-fg-muted">Haiku</span>
            <span className="ml-auto">API · simple routines, merging</span>
          </div>
        </div>
      )}
      <SidebarFoot />
    </aside>
  );
}

/** Which problem spaces the sidebar lists: a checkbox for each. The board shows them all either way. */
function SectionsMenu() {
  const spaces = useStore((s) => s.spaces);
  const areas = useStore((s) => s.areas);
  const tasks = useStore((s) => s.tasks);
  const items = useStore((s) => s.items);
  const hidden = useStore((s) => s.hiddenSections);
  const toggleSection = useStore((s) => s.toggleSection);
  const showAll = useStore((s) => s.showAllSections);
  const hiddenCount = spaces.filter((space) => hidden[space.id]).length;
  const spaceOf = (areaId: string) => areas.find((a) => a.id === areaId)?.spaceId;
  return (
    <Popover.Root>
      <Tooltip label={hiddenCount ? `Hiding ${hiddenCount} ${hiddenCount === 1 ? "section" : "sections"}` : "Sections"}>
        <Popover.Trigger
          aria-label="Sections"
          className="grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle outline-none hover:bg-bg-hover hover:text-fg data-[state=open]:bg-bg-hover data-[state=open]:text-fg"
        >
          <SlidersHorizontal className="size-3.5" />
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="z-50 w-56 rounded-md border border-border bg-bg-raised p-2 text-[12.5px] text-fg-muted shadow-lg shadow-black/20 outline-none"
        >
          <h3 className="px-1 pb-1.5 text-[11px] font-medium text-fg-faint">Show sections</h3>
          {spaces.map((space) => (
            <button
              key={space.id}
              type="button"
              role="checkbox"
              aria-checked={!hidden[space.id]}
              onClick={() => toggleSection(space.id)}
              className="flex h-7 w-full items-center gap-2 rounded px-1 text-left hover:bg-bg-hover hover:text-fg"
            >
              <CheckBox checked={!hidden[space.id]} />
              {space.name}
              {items.some((i) => i.unread && i.state === "open" && spaceOf(i.areaId) === space.id) && <span className="size-1.5 rounded-full bg-news" />}
              <span className="tabular ml-auto text-[11.5px] text-fg-subtle">{tasks.filter((t) => t.spaceId === space.id).length}</span>
            </button>
          ))}
          {hiddenCount > 0 && (
            <div className="mt-1.5 border-t border-border pt-1.5">
              <button type="button" onClick={showAll} className="flex h-7 w-full items-center rounded px-1 text-left text-accent hover:bg-bg-hover">
                Show all sections
              </button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function SpaceSection({ space, index, filter, ...dragging }: { space: Space; index: number; filter: string } & Pick<ComponentProps<typeof Section>, "drag" | "dropBefore">) {
  const areas = useStore((s) => s.areas);
  const tasks = useStore((s) => s.tasks);
  const items = useStore((s) => s.items);
  const active = useStore((s) => focusedSpace(s) === space.id);
  const focusSpace = useStore((s) => s.focusSpace);
  const [collapsed, setCollapsed] = useState(false);
  const mine = areas.filter((a) => a.spaceId === space.id);
  const listed = tasks.filter((t) => t.spaceId === space.id && (!filter || t.title.toLowerCase().includes(filter)));
  const ungrouped = listed.filter((t) => !t.areaId);
  const createTask = useStore((s) => s.createTask);
  const unread = items.some((i) => i.unread && i.state === "open" && mine.some((a) => a.id === i.areaId));

  return (
    <Section
      id={space.id}
      title={space.name}
      color={space.color}
      count={listed.length}
      empty={listed.length === 0 && (!!filter || mine.length === 0)}
      unread={unread}
      active={active}
      collapsed={collapsed}
      onToggle={() => setCollapsed(!collapsed)}
      {...dragging}
      actions={
        <Tooltip label={<TooltipLine shortcut={index < 9 ? String(index + 1) : null}>Show on the board</TooltipLine>}>
          <button
            type="button"
            aria-label={`Show ${space.name} on the board`}
            onClick={() => focusSpace(space.id)}
            className="flex size-6 items-center justify-center rounded text-fg-subtle hover:bg-bg-active hover:text-fg"
          >
            <Scan size={13} />
          </button>
        </Tooltip>
      }
    >
      {mine.map((area) => {
        const list = listed.filter((t) => t.areaId === area.id);
        if (!list.length && filter) return null;
        return (
          <div key={area.id} data-area={area.id}>
            <div className="group/area flex h-6 items-center gap-1.5 px-2 text-[11.5px] text-fg-faint">
              <GroupIcon group={area} className="size-3" />
              <span className="min-w-0 flex-1 truncate">{area.name}</span>
              <span className="hidden shrink-0 group-hover/area:flex">
                <SmallButton label={`New routine in ${area.name}`} onClick={() => void createTask(space.id, area.id)}>
                  <Plus size={13} />
                </SmallButton>
              </span>
            </div>
            {list.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </div>
        );
      })}
      {ungrouped.length > 0 && mine.length > 0 && <div className="flex h-6 items-center px-2 text-[11.5px] text-fg-faint">No group</div>}
      {ungrouped.map((task) => (
        <TaskRow key={task.id} task={task} />
      ))}
    </Section>
  );
}

function SmallButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <button type="button" aria-label={label} onClick={onClick} className="flex size-6 items-center justify-center rounded text-fg-subtle hover:bg-bg-active hover:text-fg">
        {children}
      </button>
    </Tooltip>
  );
}

/** A task, as Piccolo lists a pull request: its state, its title, and a line of what it's at. */
function TaskRow({ task }: { task: Task }) {
  const holding = useStore((s) => s.holding);
  const found = useStore((s) => s.items.filter((i) => i.taskId === task.id && i.state === "open").length);
  const unread = useStore((s) => s.items.some((i) => i.taskId === task.id && i.state === "open" && i.unread));
  const selected = useStore((s) => s.focus.type === "item" && s.items.find((i) => i.id === (s.focus as { id: string }).id)?.taskId === task.id);
  const focusTask = useStore((s) => s.focusTask);
  const edit = useStore((s) => s.edit);
  const held = task.status === "queued" && holding;

  return (
    <button
      type="button"
      onClick={() => (task.status === "new" ? edit({ type: "task", id: task.id, field: "title" }) : focusTask(task.id))}
      className={cn(
        "relative mb-px flex w-full flex-col gap-1 rounded-lg py-2 pr-2 pl-7 text-left",
        selected ? "bg-bg-active ring-1 ring-border ring-inset" : "hover:bg-bg-hover",
        (task.status === "queued" || task.disabled) && !selected && "opacity-70",
      )}
    >
      <span className="absolute top-2.5 left-2">
        {task.status === "new" && <CircleDashed size={14} className="text-fg-faint" />}
        {task.status === "running" && <LoaderCircle size={14} className="animate-spin text-accent" />}
        {task.status === "done" && <CircleCheck size={14} className="text-add" />}
        {task.status === "queued" && (held ? <CirclePause size={14} className="text-warn" /> : <Clock size={14} className="text-fg-faint" />)}
      </span>
      <span className={cn("line-clamp-2 text-[13px] leading-[18px]", task.agentPrompt && unread ? "pr-8" : "pr-4", unread ? "font-semibold text-fg" : "text-fg-muted")}>{task.title}</span>
      {task.runner && (
        <span className="flex items-center gap-1.5 text-[11.5px] text-fg-faint">
          <RunnerIcon runner={task.runner} className="size-3" />
          <span className="tabular truncate">
            {task.status === "queued"
              ? held
                ? "Held, the board is full"
                : `Waiting · ${runnerName[task.runner]}`
              : `${task.done}${task.status === "running" ? `/${task.total}` : ""} ${task.unit}`}
          </span>
          {found > 0 && (
            <Tooltip label={`${found} unresolved on the board`}>
              <span className="tabular ml-auto shrink-0">{found} unresolved</span>
            </Tooltip>
          )}
        </span>
      )}
      {task.status === "running" && (
        <span className="block h-0.5 overflow-hidden rounded-full bg-bg-active">
          <span className="block h-full bg-accent transition-[width] duration-700" style={{ width: `${(task.done / task.total) * 100}%` }} />
        </span>
      )}
      {task.agentPrompt && <Bot role="img" aria-label="Has instructions" className={cn("absolute top-2.5 size-3.5 text-fg-subtle", unread ? "right-5" : "right-2")} />}
      {unread && <span className="absolute top-3 right-2 size-1.5 rounded-full bg-news" aria-label="Reported something new" />}
    </button>
  );
}
