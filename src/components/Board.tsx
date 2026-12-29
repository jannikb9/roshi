import { ChevronRight, CirclePause, Clock, LayersPlus, ListPlus, LoaderCircle, Maximize, Minus, Plus } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { boardPoint, pushes, spaceBoxes, under, type Box } from "../lib/layout";
import { movedBy, startMove } from "../lib/move";
import { cn, plural } from "../lib/utils";
import { focusedSpace, laneItems, useStore, type Slot } from "../store";
import type { Area, Note as NoteType, Space } from "../types";
import { Card } from "./Card";
import { useCreateOnRightClick } from "./CreateMenu";
import { Editable } from "./Editable";
import { BoardMenu, DeleteItem, LookPicker, MenuLine } from "./LookMenu";
import { firstLine, Markdown } from "./Markdown";
import { Note } from "./Note";
import { Column, NoGroupStrip, TaskCard } from "./TaskCard";
import { Button, GroupIcon, IconButton, RunnerIcon, runnerName, Tooltip } from "./ui";
import { Ghost, useDrag } from "./useDrag";
import { SpaceDot } from "./ViewHeader";

/** The board's position: where the world's origin is in the viewport, and its scale. */
interface View {
  x: number;
  y: number;
  k: number;
}

const MIN_ZOOM = 0.12;
const MAX_ZOOM = 2;
/** Below this, text is too small to write in. */
const READABLE_ZOOM = 0.5;
const clamp = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
/** `k` zoomed by a factor, stopping at 100% rather than going past it. From what already reads as 100% it goes on. */
const zoomStep = (k: number, factor: number) => {
  const to = clamp(k * factor);
  return Math.round(k * 100) !== 100 && k < 1 !== to < 1 ? 1 : to;
};

/** `v` zoomed to `k`, with the point at `px`, `py` of the viewport staying where it is. */
const zoomed = (v: View, k: number, px: number, py: number): View => ({ k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k });

const FLIGHT_MS = 450;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/**
 * Where the board is, and how it moves there. A flight is stepped here rather than left to a CSS
 * transition, so that the board can be moved while it's under way: panning shifts the whole flight,
 * which goes on zooming, and zooming by hand takes over from wherever it has got to.
 */
function useView() {
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 0.5 });
  const now = useRef(view);
  const flight = useRef<{ from: View; to: View; start: number; frame: number } | null>(null);

  const show = useCallback((next: View) => {
    now.current = next;
    setView(next);
  }, []);
  const land = useCallback(() => {
    if (flight.current) cancelAnimationFrame(flight.current.frame);
    flight.current = null;
  }, []);
  useEffect(() => land, [land]);

  const fly = useCallback(
    (to: View) => {
      land();
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return show(to);
      const step = () => {
        const f = flight.current!;
        const t = Math.min(1, (performance.now() - f.start) / FLIGHT_MS);
        const at = (a: number, b: number) => a + (b - a) * easeOut(t);
        show({ x: at(f.from.x, f.to.x), y: at(f.from.y, f.to.y), k: at(f.from.k, f.to.k) });
        if (t < 1) f.frame = requestAnimationFrame(step);
        else flight.current = null;
      };
      flight.current = { from: now.current, to, start: performance.now(), frame: requestAnimationFrame(step) };
    },
    [land, show],
  );
  const pan = useCallback(
    (dx: number, dy: number) => {
      const shift = (v: View): View => ({ ...v, x: v.x + dx, y: v.y + dy });
      const f = flight.current;
      if (f) {
        f.from = shift(f.from);
        f.to = shift(f.to);
      }
      show(shift(now.current));
    },
    [show],
  );
  /** Zooms at once around a point, as a pinch does. */
  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      land();
      show(zoomed(now.current, zoomStep(now.current.k, factor), px, py));
    },
    [land, show],
  );
  /** Flies to a zoom around a point, worked out from the zoom there is, or from where a flight under way is going. */
  const flyZoom = useCallback(
    (to: (k: number) => number, px: number, py: number) => {
      const going = flight.current?.to ?? now.current;
      fly(zoomed(going, to(going.k), px, py));
    },
    [fly],
  );
  return { view, fly, pan, zoomAt, flyZoom };
}

/** How far down each problem space and note is pushed by those that have grown since they were put where they are. */
function usePushes(spaces: Space[]) {
  const [sizes, setSizes] = useState<Record<string, Pick<Box, "width" | "height">>>({});
  const ids = spaces.map((space) => space.id).join(" ");
  useLayoutEffect(() => {
    const measure = () => setSizes(Object.fromEntries(spaceBoxes().map(({ id, width, height }) => [id, { width, height }])));
    measure();
    const observer = new ResizeObserver(measure);
    document.querySelectorAll("[data-world] section").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [ids]);
  return useMemo(() => {
    const boxes = spaces.flatMap(({ id, x, y }) => (x !== null && y !== null && sizes[id] ? { id, x, y, ...sizes[id] } : []));
    const down = pushes(boxes);
    return { ofSpace: (space: Space) => down.get(space.id) ?? 0, ofNote: (note: NoteType) => down.get(under(note, boxes) ?? "") ?? 0 };
  }, [spaces, sizes]);
}

/**
 * An endless canvas, as in Figma: every problem space is a section on it, as large as what was
 * found there. Scroll pans, pinch or ⌘-scroll zooms, dragging the background pans. Focusing a
 * space or an item (by click or shortcut) flies there. Problem spaces are laid out in rows until one
 * or a note is put somewhere; from then on each stays where it is. Notes float over them.
 */
export function Board() {
  const viewport = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const { view, fly, pan, zoomAt, flyZoom } = useView();
  const spaces = useStore((s) => s.spaces);
  const notes = useStore((s) => s.notes);
  const focus = useStore((s) => s.focus);
  const flight = useStore((s) => s.flight);
  const inFocus = useStore(focusedSpace);
  const createSpace = useStore((s) => s.createSpace);
  const rightClick = useCreateOnRightClick((x, y) => boardPoint(world.current!, x, y));
  const editing = useStore((s) => s.editing);
  const loadError = useStore((s) => s.loadError);
  const loaded = useStore((s) => s.flight > 0);
  const saveError = useStore((s) => s.saveError);
  const set = useStore((s) => s.set);

  /** Flies so the targets are centred and fit together, at no more than `maxZoom`. */
  const flyTo = useCallback((targets: Element[], maxZoom: number, margin: number) => {
    if (!targets.length) return;
    const vp = viewport.current!;
    const w = world.current!;
    const worldBox = w.getBoundingClientRect();
    // Measured rather than read from state: a flight may still be under way.
    const scale = worldBox.width / w.offsetWidth;
    const boxes = targets.map((t) => t.getBoundingClientRect());
    const left = (Math.min(...boxes.map((b) => b.left)) - worldBox.left) / scale;
    const top = (Math.min(...boxes.map((b) => b.top)) - worldBox.top) / scale;
    const width = (Math.max(...boxes.map((b) => b.right)) - worldBox.left) / scale - left;
    const height = (Math.max(...boxes.map((b) => b.bottom)) - worldBox.top) / scale - top;
    const k = clamp(Math.min(maxZoom, (vp.clientWidth - margin * 2) / width, (vp.clientHeight - margin * 2) / height));
    fly({ k, x: vp.clientWidth / 2 - (left + width / 2) * k, y: vp.clientHeight / 2 - (top + height / 2) * k });
  }, [fly]);

  // Fly again when the viewport changes size (the window, the inspector, the log) or fonts arrive.
  const [resized, setResized] = useState(0);
  useEffect(() => {
    const again = () => setResized((n) => n + 1);
    const observer = new ResizeObserver(again);
    observer.observe(viewport.current!);
    document.fonts.ready.then(again);
    return () => observer.disconnect();
  }, []);

  const focusId = focus.type === "board" ? null : focus.id;
  useEffect(() => {
    // The inspector opens and closes in the same commit, so the viewport already has its new width.
    if (focus.type === "item") {
      const card = document.getElementById(`item-${focusId}`);
      if (card) flyTo([card], 1, 80);
    } else if (focus.type === "space") {
      const section = document.getElementById(`space-${focusId}`);
      if (section) flyTo([section], 1, 64);
    } else {
      flyTo([...world.current!.querySelectorAll("section, [data-note]")], 0.9, 64);
    }
  }, [focus.type, focusId, flight, resized, flyTo]);

  // What's being written has to be in view, and large enough to read: with all of its problem space
  // if that fits. A new problem space is flown to anyway.
  const editingKey = editing && !(editing.type === "space" && editing.field === "name") ? `${editing.type} ${editing.id}` : null;
  useEffect(() => {
    const field = editingKey && world.current!.querySelector("[data-editing]");
    if (!field) return;
    const target = field.closest("[data-editor]") ?? field;
    const section = field.closest("section");
    const vp = viewport.current!;
    const frame = vp.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    const inView = box.left >= frame.left && box.right <= frame.right && box.top >= frame.top && box.bottom <= frame.bottom;
    const readable = world.current!.getBoundingClientRect().width / world.current!.offsetWidth >= READABLE_ZOOM;
    // A new one made its problem space larger.
    if (inView && readable && !(section && useStore.getState().editing?.fresh)) return;
    const fits = section && Math.min((vp.clientWidth - 128) / section.offsetWidth, (vp.clientHeight - 128) / section.offsetHeight) >= READABLE_ZOOM;
    if (fits) flyTo([section], 1, 64);
    else if (!inView || !readable) flyTo([target], 1, 80);
  }, [editingKey, flyTo]);

  // Scroll pans, pinch and ⌘-scroll zoom around the pointer.
  useEffect(() => {
    const vp = viewport.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!e.ctrlKey && !e.metaKey) return pan(-e.deltaX, -e.deltaY);
      const box = vp.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - box.left, e.clientY - box.top);
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [pan, zoomAt]);

  const drag = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // With ⌃ it's a right click.
    if (e.button !== 0 || e.ctrlKey || (e.target as HTMLElement).closest("[data-card], [data-controls]")) return;
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    drag.current = { x: e.clientX, y: e.clientY };
    pan(e.clientX - from.x, e.clientY - from.y);
  };

  const zoomTo = (to: (k: number) => number) => {
    const vp = viewport.current!;
    flyZoom(to, vp.clientWidth / 2, vp.clientHeight / 2);
  };

  // The dot grid keeps a readable pitch at any zoom.
  let pitch = 24 * view.k;
  while (pitch < 16) pitch *= 2;

  const push = usePushes(spaces);
  return (
    <div
      ref={viewport}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (drag.current = null)}
      onContextMenu={rightClick.onContextMenu}
      className="relative h-full touch-none overflow-clip bg-bg-inset active:cursor-grabbing"
      style={{
        backgroundImage: "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
        backgroundSize: `${pitch}px ${pitch}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <div
        ref={world}
        data-world
        className="absolute top-0 left-0 w-[1960px] origin-top-left will-change-transform"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, "--k": view.k } as CSSProperties}
      >
        {/* Wraps like text: spaces fill a row, then the next. Each is as tall as its longest lane. Those put somewhere take no part in it. */}
        <div className="flex w-fit max-w-full flex-wrap items-start gap-x-16 gap-y-24 p-10 pt-20">
          {spaces.map((space) => (
            <Section key={space.id} space={space} push={push.ofSpace(space)} dimmed={inFocus !== null && inFocus !== space.id} />
          ))}
        </div>
        {notes.map((note) => (
          <Note key={note.id} note={note} push={push.ofNote(note)} />
        ))}
      </div>

      {rightClick.menu}

      {(loadError || (loaded && !spaces.length && !notes.length)) && (
        <div className="pointer-events-none absolute inset-0 grid place-content-center justify-items-center gap-3 text-center">
          <p className={cn("max-w-80 text-[13px]", loadError ? "text-del" : "text-fg-subtle")}>{loadError ?? "A topic holds the routines about one question. Create the first to start the board."}</p>
          {!loadError && (
            <Button data-controls variant="primary" className="pointer-events-auto" onClick={() => void createSpace()}>
              New topic
            </Button>
          )}
        </div>
      )}

      {saveError && (
        <div data-controls role="alert" className="absolute bottom-3 left-3 flex max-w-96 items-center gap-2 rounded-lg border border-border bg-bg-raised py-1.5 pr-1.5 pl-3 text-[12px] text-del shadow-lg shadow-black/20">
          <span className="min-w-0 break-words">{saveError}</span>
          <Button onClick={() => set({ saveError: null })}>OK</Button>
        </div>
      )}

      <div data-controls className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-lg border border-border bg-bg-raised p-1 shadow-lg shadow-black/20">
        <IconButton label="Zoom out" onClick={() => zoomTo((k) => zoomStep(k, 1 / 1.25))}>
          <Minus className="size-3.5" />
        </IconButton>
        <Tooltip label="Zoom to 100%">
          <button type="button" aria-label={`Zoom to 100%, now ${Math.round(view.k * 100)}%`} onClick={() => zoomTo(() => 1)} className="tabular h-6 w-10 rounded-md text-center text-[11px] text-fg-subtle transition-colors hover:bg-bg-hover hover:text-fg">
            {Math.round(view.k * 100)}%
          </button>
        </Tooltip>
        <IconButton label="Zoom in" onClick={() => zoomTo((k) => zoomStep(k, 1.25))}>
          <Plus className="size-3.5" />
        </IconButton>
        <span className="mx-0.5 h-4 w-px bg-border" />
        <IconButton label="Whole board" shortcut="0" onClick={() => useStore.getState().focusBoard()}>
          <Maximize className="size-3.5" />
        </IconButton>
      </div>
    </div>
  );
}

/** A problem space: a labelled frame with its tasks in no group, then a lane per area. Kept as it is while the board moves. */
const Section = memo(function Section({ space, push, dimmed }: { space: Space; push: number; dimmed: boolean }) {
  const areas = useStore((s) => s.areas);
  const items = useStore((s) => s.items);
  const tasks = useStore((s) => s.tasks);
  const focused = useStore((s) => s.focus.type === "space" && s.focus.id === space.id);
  const createTask = useStore((s) => s.createTask);
  const createArea = useStore((s) => s.createArea);
  const moving = useStore((s) => (s.moving?.space === space.id ? s.moving : null));
  const mine = tasks.filter((t) => t.spaceId === space.id);
  const ungrouped = mine.filter((t) => !t.areaId);
  const lanes = areas.filter((a) => a.spaceId === space.id);
  const open = items.filter((i) => i.state === "open" && lanes.some((a) => a.id === i.areaId));
  const problems = open.filter((i) => i.kind === "problem").length;

  return (
    <section
      id={`space-${space.id}`}
      data-space={space.id}
      data-look={space.color}
      className={cn(
        "rounded-2xl border bg-bg-raised transition-[opacity,border-color] duration-300",
        space.x === null ? "relative" : "absolute w-max",
        moving && "z-20 shadow-lg shadow-black/30",
        focused ? "border-look-focus" : "border-look-border",
        dimmed && !moving && "opacity-35",
      )}
      style={{ ...(space.x !== null && { left: space.x, top: space.y! + push }), ...movedBy(moving) }}
    >
      <SpaceLabel space={space} focused={focused} groups={lanes.length} tasks={mine.length}>
        {open.length === 0 ? plural(mine.length, "routine") : `${plural(problems, "problem")} · ${plural(open.length - problems, "finding")}`}
      </SpaceLabel>
      <Description space={space} />
      {/* The columns are all as tall as the longest, so a task can be dropped anywhere below a short one. */}
      <div className="flex gap-5 p-4">
        {/* Tasks in no group. Until there are groups these are simply the tasks. */}
        {(ungrouped.length > 0 || !lanes.length) && (
          <Column spaceId={space.id} areaId={null}>
            {lanes.length > 0 && (
              <div className="flex h-5 items-center">
                <span className={cn(heading, "flex-1 text-fg-faint")}>No group</span>
                <AddHere label="New routine in no group" onClick={() => void createTask(space.id)} />
              </div>
            )}
            {ungrouped.map((task) => (
              <TaskCard key={task.id} task={task} />
            ))}
            {!mine.length && !lanes.length && (
              <div className="flex gap-1">
                <Button data-card className="-ml-1.5 text-fg-subtle" onClick={() => void createTask(space.id)}>
                  <ListPlus className="size-3.5" /> New routine
                </Button>
                <Button data-card className="text-fg-subtle" onClick={() => void createArea(space.id)}>
                  <LayersPlus className="size-3.5" /> New group
                </Button>
              </div>
            )}
          </Column>
        )}
        {lanes.map((area) => (
          <Lane key={area.id} area={area} />
        ))}
        <LastSlot spaceId={space.id} />
      </div>
      {!ungrouped.length && lanes.length > 0 && <NoGroupStrip spaceId={space.id} />}
    </section>
  );
});

/**
 * A problem space's number, name and count. It shrinks as the board is zoomed out, but slower than
 * what's in the problem space, so that it can still be read. The number opens its color; the name flies there, and once there is written in.
 * Dragging any of it moves the problem space.
 */
function SpaceLabel({ space, focused, groups, tasks, children }: { space: Space; focused: boolean; groups: number; tasks: number; children: string }) {
  const focusSpace = useStore((s) => s.focusSpace);
  const edit = useStore((s) => s.edit);
  const update = useStore((s) => s.updateSpace);
  const remove = useStore((s) => s.deleteSpace);
  const editing = useStore((s) => (s.editing?.type === "space" && s.editing.id === space.id && s.editing.field === "name" ? s.editing : null));
  const name = "text-[16px] leading-6 font-semibold";
  const inIt = [groups > 0 && plural(groups, "group"), tasks > 0 && plural(tasks, "routine")].filter(Boolean).join(" and ");
  return (
    <div data-card onPointerDown={(e) => startMove(e, { space: space.id })} className="absolute bottom-full left-0 mb-2 flex origin-bottom-left items-center gap-1 whitespace-nowrap" style={{ transform: "scale(max(1, pow(var(--k), -0.5)))" }}>
      <BoardMenu
        label={`Color of ${space.name}`}
        trigger={<SpaceDot color={space.color} className="size-2.5" />}
        className="grid size-5 shrink-0 place-items-center rounded-md bg-look-soft hover:ring-1 hover:ring-look"
      >
        {(close) => (
          <>
            <LookPicker color={space.color} onChange={(look) => void update(space.id, look)} />
            <MenuLine />
            <DeleteItem
              label="Delete topic"
              title={`Delete “${space.name}”?`}
              close={close}
              warning={inIt && `This also deletes its ${inIt}. It can't be undone.`}
              onDelete={() => void remove(space.id)}
            />
          </>
        )}
      </BoardMenu>
      {editing ? (
        <Editable
          label="Name of the topic"
          value={space.name}
          focus
          fresh={editing.fresh}
          onSave={(name) => void update(space.id, { name })}
          onDone={() => edit(null)}
          className={cn(name, "h-6 min-w-8 rounded-md px-1 whitespace-pre text-fg ring-1 ring-look-focus")}
        />
      ) : (
        <button
          type="button"
          data-card
          title={focused ? "Click to rename, drag to move" : "Drag to move"}
          onClick={() => (focused ? edit({ type: "space", id: space.id, field: "name" }) : focusSpace(space.id))}
          className={cn(name, "rounded-md px-1 hover:bg-bg-hover", focused ? "cursor-text text-look-focus" : "text-fg")}
        >
          {space.name}
        </button>
      )}
      <span className="pl-1 text-[12px] text-fg-subtle">{children}</span>
    </div>
  );
}

/**
 * What a problem space is about, and what adds to it. The description is its first line until it's
 * opened; one that fits on that line has nothing to open. Clicking the text writes in it, and dragging
 * that line moves the problem space, as its label does.
 */
function Description({ space }: { space: Space }) {
  const edit = useStore((s) => s.edit);
  const update = useStore((s) => s.updateSpace);
  const createTask = useStore((s) => s.createTask);
  const createArea = useStore((s) => s.createArea);
  const editing = useStore((s) => s.editing?.type === "space" && s.editing.id === space.id && s.editing.field === "question");
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const text = space.question.trim();
  const first = firstLine(text);
  const expandable = clipped || text.includes("\n");
  const expanded = open && expandable && !editing;
  const write = () => edit({ type: "space", id: space.id, field: "question" });

  // Only the closed line can tell, and it's as wide as the lanes below make it.
  const measure = useCallback((el: HTMLDivElement) => {
    const observer = new ResizeObserver(() => setClipped(el.scrollWidth > el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // None of it takes part in how wide the section is: long descriptions wrap over its lanes.
  return (
    <div className="rounded-t-[15px] border-b border-border-subtle bg-look-wash text-[12px] leading-[18px] text-fg-subtle">
      <div data-card onPointerDown={(e) => startMove(e, { space: space.id })} className="flex items-start gap-0.5 py-1.5 pr-2.5 pl-4">
        {editing ? (
          <Editable
            label="Description"
            value={text}
            multiline
            placeholder="What do you want to understand?"
            focus
            onSave={(question) => void update(space.id, { question })}
            onDone={() => edit(null)}
            className="my-[3px] w-0 min-w-0 flex-1 text-fg-muted"
          />
        ) : (
          <>
            {expandable && (
              <button
                type="button"
                data-card
                aria-expanded={expanded}
                aria-label={expanded ? "Show only the first line" : "Show all of the description"}
                onClick={() => setOpen(!expanded)}
                className="-ml-1.5 grid size-6 shrink-0 place-items-center rounded text-fg-faint hover:bg-bg-hover hover:text-fg"
              >
                <ChevronRight className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
              </button>
            )}
            <button type="button" data-card onClick={write} className="flex h-6 min-w-0 flex-1 cursor-text items-center text-left hover:text-fg-muted">
              {!text && <span className="w-0 min-w-0 flex-1 truncate text-fg-faint">Add a description</span>}
              {expanded && "Description"}
              {text && !expanded && (
                <div key={first} ref={measure} className="w-0 min-w-0 flex-1 truncate">
                  <Markdown text={first} className="[&_p]:inline" />
                </div>
              )}
            </button>
          </>
        )}
        <IconButton data-card label="New routine" shortcut="R" className="size-6 shrink-0 text-fg-faint" onClick={() => void createTask(space.id)}>
          <ListPlus className="size-3.5" />
        </IconButton>
        <IconButton data-card label="New group" shortcut="G" className="size-6 shrink-0 text-fg-faint" onClick={() => void createArea(space.id)}>
          <LayersPlus className="size-3.5" />
        </IconButton>
      </div>
      {expanded && (
        <div data-card onClick={write} className="flex cursor-text px-4 pb-3">
          <Markdown text={text} className="w-0 min-w-0 flex-1" />
        </div>
      )}
    </div>
  );
}

/** Adds to a column from its heading, where it takes no room of its own. */
function AddHere({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <IconButton data-card label={label} className="size-5 shrink-0 text-fg-faint" onClick={onClick}>
      <Plus className="size-3.5" />
    </IconButton>
  );
}

const heading = "text-[12px] leading-5 font-semibold";

/** Where a dragged group would go, marked in the gap between two columns. */
const slotLine = "pointer-events-none absolute inset-y-0 w-0.5 rounded-full bg-accent";

/** The place after the last column. It takes no room: it undoes the gap before it. */
function LastSlot({ spaceId }: { spaceId: string }) {
  const over = useStore((s) => s.dropSlot?.spaceId === spaceId && s.dropSlot.before === null);
  if (!over) return null;
  return (
    <div className="relative -ml-5">
      <div className={cn(slotLine, "left-[7px]")} />
    </div>
  );
}

/** The place for a group at a point of the window: anywhere in a problem space, by which columns it's between. */
function slotAt(x: number, y: number, area: Area): Slot | null {
  const section = document.elementFromPoint(x, y)?.closest<HTMLElement>('section[id^="space-"]');
  if (!section) return null;
  const spaceId = section.id.slice("space-".length);
  const lanes = [...section.querySelectorAll<HTMLElement>("[data-area]")];
  const next = lanes.findIndex((lane) => {
    const box = lane.getBoundingClientRect();
    return x < box.left + box.width / 2;
  });
  const at = next < 0 ? lanes.length : next;
  // Right before or after itself it stays where it is.
  if ([at, at - 1].some((i) => lanes[i]?.dataset.area === area.id)) return null;
  return { spaceId, before: lanes[at]?.dataset.area ?? null };
}

/** An area's column: its unresolved cards, then what agents are doing there now. */
function Lane({ area }: { area: Area }) {
  const items = useStore((s) => s.items);
  const tasks = useStore((s) => s.tasks);
  const filter = useStore((s) => s.filter);
  const showResolved = useStore((s) => s.showResolved);
  const holding = useStore((s) => s.holding);
  const set = useStore((s) => s.set);
  const edit = useStore((s) => s.edit);
  const update = useStore((s) => s.updateArea);
  const remove = useStore((s) => s.deleteArea);
  const createTask = useStore((s) => s.createTask);
  const move = useStore((s) => s.moveArea);
  const slotBefore = useStore((s) => s.dropSlot?.before === area.id);
  const { ghost, handlers, endsDrag } = useDrag<Slot>({
    at: (x, y) => slotAt(x, y, area),
    show: (dropSlot) => set({ dropSlot }),
    drop: (to) => void move(area.id, to),
  });
  const editing = useStore((s) => (s.editing?.type === "area" && s.editing.id === area.id ? s.editing : null));
  const shown = laneItems(items, area.id, filter, showResolved);
  const settled = items.filter((i) => i.areaId === area.id && i.state !== "open").length;
  const mine = tasks.filter((t) => t.areaId === area.id);
  const created = mine.filter((t) => t.status === "new");
  const running = mine.filter((t) => t.status === "running");
  const queued = mine.filter((t) => t.status === "queued").length;

  return (
    <Column id={`area-${area.id}`} spaceId={area.spaceId} areaId={area.id} faded={!!ghost}>
      {slotBefore && <div className={cn(slotLine, "-left-[11px]")} />}
      <div data-look={area.color} className="flex h-5 items-center gap-1.5">
        <BoardMenu label={`Icon and color of ${area.name}`} trigger={<GroupIcon group={area} className="size-3" />} className="grid size-5 shrink-0 place-items-center rounded-md bg-look-soft hover:ring-1 hover:ring-look">
          {(close) => (
            <>
              <LookPicker color={area.color} icon={area.icon} onChange={(look) => void update(area.id, look)} />
              <MenuLine />
              <DeleteItem
                label="Delete group"
                title={`Delete “${area.name}”?`}
                warning={mine.length > 0 ? "Its routines stay in the topic, in no group." : undefined}
                close={close}
                onDelete={() => void remove(area.id)}
              />
            </>
          )}
        </BoardMenu>
        {editing ? (
          <Editable
            label="Name of the group"
            value={area.name}
            focus
            fresh={editing.fresh}
            onSave={(name) => void update(area.id, { name })}
            onDone={() => edit(null)}
            className={cn(heading, "h-5 min-w-0 flex-1 rounded ring-1 ring-look-focus ring-offset-2 ring-offset-bg-raised whitespace-pre text-fg")}
          />
        ) : (
          <button
            type="button"
            data-card
            title="Click to rename, drag to move"
            {...handlers}
            onClick={(e) => endsDrag(e) || edit({ type: "area", id: area.id })}
            className={cn(heading, "min-w-0 flex-1 cursor-text truncate text-left text-fg-subtle hover:text-fg")}
          >
            {area.name}
          </button>
        )}
        <AddHere label={`New routine in ${area.name}`} onClick={() => void createTask(area.spaceId, area.id)} />
      </div>
      {ghost && (
        <Ghost style={{ ...ghost, width: undefined }} className="flex items-center gap-2 rounded-lg border bg-bg px-2.5 py-2 whitespace-nowrap">
          <GroupIcon group={area} />
          <span className={cn(heading, "text-fg")}>{area.name}</span>
          <span className="text-[12px] text-fg-subtle">{plural(mine.length, "routine")}</span>
        </Ghost>
      )}
      {shown.map((item) => (
        <Card key={item.id} item={item} />
      ))}
      {running.map((task) => (
        <div key={task.id} className="rounded-lg border border-dashed border-border-strong px-3 py-2.5 text-[12px] text-fg-subtle">
          <div className="flex items-center gap-1.5">
            <LoaderCircle className="size-3.5 animate-spin text-accent" />
            <RunnerIcon runner={task.runner ?? "claude"} />
            <span className="font-medium text-fg-muted">{runnerName[task.runner ?? "claude"]}</span>
            <span className="tabular ml-auto">
              {task.done}/{task.total} {task.unit}
            </span>
          </div>
          <div className="mt-1 line-clamp-2">{task.title}</div>
        </div>
      ))}
      {created.map((task) => (
        <TaskCard key={task.id} task={task} />
      ))}
      {created.length === 0 && shown.length === 0 && running.length === 0 && queued === 0 && <div className="py-2 text-[12px] text-fg-faint">{mine.length ? "Nothing unresolved" : "No routines yet"}</div>}
      {queued > 0 && (
        <div className={cn("flex items-center gap-1.5 text-[12px]", holding ? "text-warn" : "text-fg-faint")}>
          {holding ? <CirclePause className="size-3.5" /> : <Clock className="size-3.5" />}
          {plural(queued, "routine")} {holding ? "held, the board is full" : "waiting"}
        </div>
      )}
      {settled > 0 && !showResolved && (
        <button type="button" data-card onClick={() => set({ showResolved: true })} className="self-start text-[12px] text-fg-faint hover:text-fg-muted">
          {settled} resolved or dismissed
        </button>
      )}
    </Column>
  );
}
