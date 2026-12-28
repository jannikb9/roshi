import * as Popover from "@radix-ui/react-popover";
import { Layers, ListPlus, Plus, Scan, StickyNote } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { useStore } from "../store";
import type { Point } from "../types";
import { MenuLine } from "./LookMenu";
import { Tooltip } from "./ui";

const content = "z-50 w-52 rounded-md border border-border bg-bg-raised p-1.5 text-[12.5px] text-fg-muted shadow-lg shadow-black/20 outline-none";

function Item({ icon: Icon, shortcut, onClick, children }: { icon: typeof Plus; shortcut?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex h-7 w-full items-center gap-2 rounded px-1.5 text-left hover:bg-bg-hover hover:text-fg">
      <Icon className="size-3.5 text-fg-subtle" />
      {children}
      {shortcut && <kbd className="ml-auto font-sans text-[11px] text-fg-subtle">{shortcut}</kbd>}
    </button>
  );
}

/** The + menu: a routine, a group or a problem space. */
export function CreateMenu() {
  const createTask = useStore((s) => s.createTask);
  const createArea = useStore((s) => s.createArea);
  const createSpace = useStore((s) => s.createSpace);
  const [open, setOpen] = useState(false);
  const pick = (create: () => Promise<void>) => () => {
    setOpen(false);
    void create();
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip label="Create">
        <Popover.Trigger
          aria-label="Create"
          className="inline-flex size-7 items-center justify-center rounded-md text-fg-subtle outline-none hover:bg-bg-hover hover:text-fg data-[state=open]:bg-bg-hover data-[state=open]:text-fg"
        >
          <Plus size={15} />
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={4} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} className={content}>
          <Item icon={ListPlus} shortcut="R" onClick={pick(() => createTask())}>
            New routine
          </Item>
          <Item icon={Layers} shortcut="G" onClick={pick(() => createArea())}>
            New group
          </Item>
          <Item icon={Scan} shortcut="S" onClick={pick(createSpace)}>
            New problem space
          </Item>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Where a right click was, and the problem space and group under it, if any. */
interface Spot {
  x: number;
  y: number;
  spaceId?: string;
  areaId?: string;
  /** The same spot on the board, if it was there. */
  at?: Point;
}

/**
 * What a right click creates: a routine or a group in the problem space under the pointer, or a
 * new problem space anywhere. On the board, whose `toBoard` says where a point of the window is on it,
 * also a note right there. What it's on says so with `data-space` and `data-area`. Text that's
 * being written and links keep the system's menu.
 */
export function useCreateOnRightClick(toBoard?: (x: number, y: number) => Point) {
  const createTask = useStore((s) => s.createTask);
  const createArea = useStore((s) => s.createArea);
  const createSpace = useStore((s) => s.createSpace);
  const createNote = useStore((s) => s.createNote);
  const [spot, setSpot] = useState<Spot | null>(null);

  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    const on = e.target as Element;
    if (on.closest("input, textarea, [contenteditable], a[href]")) return;
    e.preventDefault();
    // Also those in portals, this menu among them: React has their events pass through here.
    if (on.closest("[data-controls]")) return;
    setSpot({
      x: e.clientX,
      y: e.clientY,
      spaceId: on.closest<HTMLElement>("[data-space]")?.dataset.space,
      areaId: on.closest<HTMLElement>("[data-area]")?.dataset.area,
      at: toBoard?.(e.clientX, e.clientY),
    });
  };
  const pick = (create: () => Promise<void>) => () => {
    setSpot(null);
    void create();
  };

  const menu = spot && (
    <Popover.Root key={`${spot.x} ${spot.y}`} open onOpenChange={(open) => !open && setSpot(null)}>
      <Popover.Anchor className="pointer-events-none fixed" style={{ left: spot.x, top: spot.y }} />
      <Popover.Portal>
        <Popover.Content
          data-controls
          aria-label="Create"
          align="start"
          sideOffset={2}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className={content}
        >
          {spot.spaceId && (
            <>
              <Item icon={ListPlus} onClick={pick(() => createTask(spot.spaceId, spot.areaId))}>
                {spot.areaId ? "New routine in this group" : "New routine"}
              </Item>
              <Item icon={Layers} onClick={pick(() => createArea(spot.spaceId))}>
                New group
              </Item>
              <MenuLine />
            </>
          )}
          {spot.at && (
            <Item icon={StickyNote} onClick={pick(() => createNote(spot.at!))}>
              Add note
            </Item>
          )}
          {/* Between the others it goes where you clicked, but not on top of one. */}
          <Item icon={Scan} shortcut="S" onClick={pick(() => createSpace(spot.spaceId ? undefined : spot.at))}>
            New problem space
          </Item>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
  return { onContextMenu, menu };
}
