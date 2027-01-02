import * as Popover from "@radix-ui/react-popover";
import { Bot, CircleDashed, Keyboard, Plus, Scan, Search, SlidersHorizontal } from "lucide-react";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { focusedSpace, useStore } from "../store";
import { isTauri } from "../lib/api";
import type { Space, Task } from "../types";
import { CreateMenu, useCreateOnRightClick } from "./CreateMenu";
import { Nav, Scopes } from "./Nav";
import { Section, SectionLine, type SectionSlot } from "./Section";
import { WorkspaceMenu } from "./WorkspaceMenu";
import { CheckBox, GroupIcon, IconButton, Tooltip, TooltipLine } from "./ui";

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
  const set = useStore((s) => s.set);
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

  return (
    <aside className="sidebar-surface flex h-full w-[272px] shrink-0 flex-col border-r border-border-subtle">
      <div data-tauri-drag-region className="flex h-13 shrink-0 items-center justify-end gap-1 px-3">
        {!isTauri && <TrafficLights />}
        <IconButton label="Keyboard shortcuts" shortcut="?" className="size-7" onClick={() => set({ shortcutsOpen: true })}>
          <Keyboard size={15} />
        </IconButton>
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
        </>
      )}
    </aside>
  );
}

/** Which problem spaces the sidebar lists: a checkbox for each. The board shows them all either way. */
function SectionsMenu() {
  const spaces = useStore((s) => s.spaces);
  const tasks = useStore((s) => s.tasks);
  const hidden = useStore((s) => s.hiddenSections);
  const toggleSection = useStore((s) => s.toggleSection);
  const showAll = useStore((s) => s.showAllSections);
  const hiddenCount = spaces.filter((space) => hidden[space.id]).length;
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
  const active = useStore((s) => focusedSpace(s) === space.id);
  const focusSpace = useStore((s) => s.focusSpace);
  const [collapsed, setCollapsed] = useState(false);
  const mine = areas.filter((a) => a.spaceId === space.id);
  const listed = tasks.filter((t) => t.spaceId === space.id && (!filter || t.title.toLowerCase().includes(filter)));
  const ungrouped = listed.filter((t) => !t.areaId);
  const createTask = useStore((s) => s.createTask);

  return (
    <Section
      id={space.id}
      title={space.name}
      color={space.color}
      count={listed.length}
      empty={listed.length === 0 && (!!filter || mine.length === 0)}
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

/** A task, as Piccolo lists a pull request. */
function TaskRow({ task }: { task: Task }) {
  const edit = useStore((s) => s.edit);

  return (
    <button
      type="button"
      onClick={() => edit({ type: "task", id: task.id, field: "title" })}
      className={cn("relative mb-px flex w-full flex-col gap-1 rounded-lg py-2 pr-2 pl-7 text-left hover:bg-bg-hover", task.disabled && "opacity-70")}
    >
      <CircleDashed size={14} className="absolute top-2.5 left-2 text-fg-faint" />
      <span className="line-clamp-2 pr-4 text-[13px] leading-[18px] text-fg-muted">{task.title}</span>
      {task.agentPrompt && <Bot role="img" aria-label="Has instructions" className="absolute top-2.5 right-2 size-3.5 text-fg-subtle" />}
    </button>
  );
}
