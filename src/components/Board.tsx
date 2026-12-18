import { ChevronRight, CircleDashed, CirclePause, Clock, Layers, LoaderCircle, Maximize, Minus, Plus } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn, plural } from "../lib/utils";
import { focusedSpace, laneItems, useStore, type Place } from "../store";
import type { Area, Space, Task } from "../types";
import { Card } from "./Card";
import { firstLine, Markdown } from "./Markdown";
import { Button, IconButton, RunnerIcon, runnerName, SourceIcon } from "./ui";

/** The board's position: where the world's origin is in the viewport, and its scale. */
interface View {
  x: number;
  y: number;
  k: number;
}

const MIN_ZOOM = 0.12;
const MAX_ZOOM = 2;
const clamp = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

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
      show(zoomed(now.current, clamp(now.current.k * factor), px, py));
    },
    [land, show],
  );
  /** Flies to a zoom around a point. Pressed again meanwhile, it adds to where the flight is going. */
  const flyZoom = useCallback(
    (factor: number, px: number, py: number) => {
      const going = flight.current?.to ?? now.current;
      fly(zoomed(going, clamp(going.k * factor), px, py));
    },
    [fly],
  );
  return { view, fly, pan, zoomAt, flyZoom };
}

/**
 * An endless canvas, as in Figma: every problem space is a section on it, as large as what was
 * found there. Scroll pans, pinch or ⌘-scroll zooms, dragging the background pans. Focusing a
 * space or an item (by click or shortcut) flies there.
 */
export function Board() {
  const viewport = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const { view, fly, pan, zoomAt, flyZoom } = useView();
  const spaces = useStore((s) => s.spaces);
  const focus = useStore((s) => s.focus);
  const flight = useStore((s) => s.flight);
  const inFocus = useStore(focusedSpace);
  const edit = useStore((s) => s.edit);
  const loadError = useStore((s) => s.loadError);
  const loaded = useStore((s) => s.flight > 0);
  const moveError = useStore((s) => s.moveError);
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
      flyTo([...world.current!.querySelectorAll("section")], 0.9, 64);
    }
  }, [focus.type, focusId, flight, resized, flyTo]);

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
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-card], [data-controls]")) return;
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    drag.current = { x: e.clientX, y: e.clientY };
    pan(e.clientX - from.x, e.clientY - from.y);
  };

  const zoomBy = (factor: number) => {
    const vp = viewport.current!;
    flyZoom(factor, vp.clientWidth / 2, vp.clientHeight / 2);
  };

  // The dot grid keeps a readable pitch at any zoom.
  let pitch = 24 * view.k;
  while (pitch < 16) pitch *= 2;

  return (
    <div
      ref={viewport}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (drag.current = null)}
      className="relative h-full touch-none overflow-hidden bg-bg-inset active:cursor-grabbing"
      style={{
        backgroundImage: "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
        backgroundSize: `${pitch}px ${pitch}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <div
        ref={world}
        className="absolute top-0 left-0 w-[1960px] origin-top-left will-change-transform"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, "--k": view.k } as CSSProperties}
      >
        {/* Wraps like text: spaces fill a row, then the next. Each is as tall as its longest lane. */}
        <div className="flex w-fit max-w-full flex-wrap items-start gap-x-16 gap-y-24 p-10 pt-20">
          {spaces.map((space, index) => (
            <Section key={space.id} space={space} index={index} dimmed={inFocus !== null && inFocus !== space.id} />
          ))}
        </div>
      </div>

      {(loadError || (loaded && !spaces.length)) && (
        <div data-controls className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-center">
          <p className={cn("max-w-80 text-[13px]", loadError ? "text-del" : "text-fg-subtle")}>{loadError ?? "A problem space holds the tasks about one question. Create the first to start the board."}</p>
          {!loadError && (
            <Button variant="primary" onClick={() => edit({ type: "space" })}>
              New problem space
            </Button>
          )}
        </div>
      )}

      {moveError && (
        <div data-controls role="alert" className="absolute bottom-3 left-3 flex max-w-96 items-center gap-2 rounded-lg border border-border bg-bg-raised py-1.5 pr-1.5 pl-3 text-[12px] text-del shadow-lg shadow-black/20">
          <span className="min-w-0 break-words">{moveError}</span>
          <Button onClick={() => set({ moveError: null })}>OK</Button>
        </div>
      )}

      <div data-controls className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-lg border border-border bg-bg-raised p-1 shadow-lg shadow-black/20">
        <IconButton label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>
          <Minus className="size-3.5" />
        </IconButton>
        <span className="tabular w-10 text-center text-[11px] text-fg-subtle">{Math.round(view.k * 100)}%</span>
        <IconButton label="Zoom in" onClick={() => zoomBy(1.25)}>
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
const Section = memo(function Section({ space, index, dimmed }: { space: Space; index: number; dimmed: boolean }) {
  const areas = useStore((s) => s.areas);
  const items = useStore((s) => s.items);
  const focused = useStore((s) => s.focus.type === "space" && s.focus.id === space.id);
  const focusSpace = useStore((s) => s.focusSpace);
  const edit = useStore((s) => s.edit);
  const tasks = useStore((s) => s.tasks);
  const ungrouped = tasks.filter((t) => t.spaceId === space.id && !t.areaId);
  const lanes = areas.filter((a) => a.spaceId === space.id);
  const open = items.filter((i) => i.state === "open" && lanes.some((a) => a.id === i.areaId));
  const problems = open.filter((i) => i.kind === "problem").length;

  return (
    <section
      id={`space-${space.id}`}
      className={cn(
        "relative rounded-2xl border bg-bg-raised transition-[opacity,border-color] duration-300",
        focused ? "border-accent" : "border-border",
        dimmed && "opacity-35",
      )}
    >
      {/* The label keeps its size on screen however far out the board is zoomed, as Figma's do. */}
      <button
        type="button"
        data-card
        onClick={() => focusSpace(space.id)}
        className="absolute bottom-full left-0 mb-2 flex origin-bottom-left items-baseline gap-2 rounded-md px-1 whitespace-nowrap hover:bg-bg-hover"
        style={{ transform: "scale(max(1, calc(0.8 / var(--k))))" }}
      >
        <span className="tabular text-[12px] font-medium text-fg-faint">{index + 1}</span>
        <span className={cn("text-[16px] font-semibold", focused ? "text-accent" : "text-fg")}>{space.name}</span>
        <span className="text-[12px] text-fg-subtle">
          {open.length === 0 ? plural(tasks.filter((t) => t.spaceId === space.id).length, "task") : `${plural(problems, "problem")} · ${plural(open.length - problems, "finding")}`}
        </span>
      </button>
      <Description space={space} />
      {/* The columns are all as tall as the longest, so a task can be dropped anywhere below a short one. */}
      <div className="flex gap-5 p-5">
        {/* Tasks in no group. Until there are groups these are simply the tasks. */}
        <Column spaceId={space.id} areaId={null}>
          {lanes.length > 0 && <div className="flex h-5 items-center text-[11px] font-semibold tracking-wide text-fg-faint uppercase">No group</div>}
          {ungrouped.map((task) => (
            <NewTask key={task.id} task={task} />
          ))}
          <AddButton label="New task" onClick={() => edit({ type: "task", spaceId: space.id })} />
        </Column>
        {lanes.map((area) => (
          <Lane key={area.id} area={area} />
        ))}
        {/* Looks like a group's heading, and is where the next group's will be. */}
        <button
          type="button"
          data-card
          onClick={() => edit({ type: "area", spaceId: space.id })}
          className="flex h-5 shrink-0 items-center gap-1.5 self-start rounded text-[11px] font-semibold tracking-wide whitespace-nowrap text-fg-faint uppercase hover:text-fg"
        >
          <Layers className="size-3.5" />
          New group
        </button>
      </div>
    </section>
  );
});

/**
 * What a problem space is about, as its first line until it's opened. One that fits on that line
 * has nothing to open.
 */
function Description({ space }: { space: Space }) {
  const edit = useStore((s) => s.edit);
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const text = space.question.trim();
  const first = firstLine(text);
  const expandable = clipped || text.includes("\n");
  const expanded = open && expandable;

  // Only the closed line can tell, and it's as wide as the lanes below make it.
  const measure = useCallback((el: HTMLDivElement) => {
    const observer = new ResizeObserver(() => setClipped(el.scrollWidth > el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Neither takes part in how wide the section is: long descriptions wrap over its lanes.
  const preview = (
    <div key={first} ref={measure} className="w-0 min-w-0 flex-1 truncate">
      <Markdown text={first} className="[&_p]:inline" />
    </div>
  );
  return (
    <div className="border-b border-border-subtle text-[12px] text-fg-subtle">
      <div className="flex items-center gap-2 py-2 pr-3 pl-5">
        {expandable ? (
          <button
            type="button"
            data-card
            aria-expanded={expanded}
            onClick={() => setOpen(!expanded)}
            className="-ml-1.5 flex min-w-0 flex-1 items-center gap-1 rounded py-1 pr-1.5 pl-0.5 text-left hover:bg-bg-hover hover:text-fg-muted"
          >
            <ChevronRight className={cn("size-3.5 shrink-0 text-fg-faint transition-transform", expanded && "rotate-90")} />
            {expanded ? "Description" : preview}
          </button>
        ) : (
          preview
        )}
        <button type="button" data-card onClick={() => edit({ type: "space", id: space.id })} className="shrink-0 rounded px-1.5 py-1 text-fg-faint hover:bg-bg-hover hover:text-fg">
          Edit
        </button>
      </div>
      {expanded && (
        <div data-card className="selectable flex px-5 pb-4">
          <Markdown text={text} className="w-0 min-w-0 flex-1" />
        </div>
      )}
    </div>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" data-card onClick={onClick} className="flex h-6 items-center gap-1.5 self-start rounded-md px-1.5 text-[12px] whitespace-nowrap text-fg-faint hover:bg-bg-hover hover:text-fg">
      <Plus className="size-3.5" />
      {label}
    </button>
  );
}

/** A column that tasks can be dropped in. */
function Column({ id, spaceId, areaId, children }: Place & { id?: string; children: ReactNode }) {
  const over = useStore((s) => s.dropAt?.spaceId === spaceId && s.dropAt.areaId === areaId);
  return (
    <div id={id} data-column data-space={spaceId} data-area={areaId ?? undefined} className="relative flex w-[280px] shrink-0 flex-col gap-2.5">
      {over && <div className="pointer-events-none absolute -inset-2 rounded-xl border border-accent bg-accent/5" />}
      {children}
    </div>
  );
}

/** The column at a point of the window, unless the task is already in it. */
function placeAt(x: number, y: number, task: Task): Place | null {
  const column = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-column]");
  if (!column) return null;
  const place = { spaceId: column.dataset.space!, areaId: column.dataset.area ?? null };
  return place.spaceId === task.spaceId && place.areaId === task.areaId ? null : place;
}

/** How far the pointer goes before a press is a drag and no longer a click. */
const DRAG_FROM = 5;

/** Lets a task be dragged to another column. Esc leaves it where it is. */
function useTaskDrag(task: Task) {
  const set = useStore((s) => s.set);
  const moveTask = useStore((s) => s.moveTask);
  const press = useRef<{ x: number; y: number; left: number; top: number; width: number; scale: number } | null>(null);
  const dragged = useRef(false);
  /** Where the copy under the pointer is, while there is one. */
  const [ghost, setGhost] = useState<CSSProperties | null>(null);
  const dragging = ghost !== null;

  const stop = useCallback(() => {
    press.current = null;
    setGhost(null);
    set({ dropAt: null });
  }, [set]);

  useEffect(() => {
    if (!dragging) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Nothing else on the board takes keys meanwhile.
      e.stopImmediatePropagation();
      if (e.key === "Escape") stop();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [dragging, stop]);

  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      dragged.current = false;
      if (e.button !== 0) return;
      const el = e.currentTarget;
      const box = el.getBoundingClientRect();
      press.current = { x: e.clientX, y: e.clientY, left: box.left, top: box.top, width: el.offsetWidth, scale: box.width / el.offsetWidth };
      el.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const from = press.current;
      if (!from) return;
      const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
      if (!dragged.current && Math.hypot(dx, dy) < DRAG_FROM) return;
      dragged.current = true;
      setGhost({ left: from.left + dx, top: from.top + dy, width: from.width, transform: `scale(${from.scale})` });
      set({ dropAt: placeAt(e.clientX, e.clientY, task) });
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      // Looked up again: the board may have been scrolled under a pointer that stood still.
      const to = press.current && dragged.current ? placeAt(e.clientX, e.clientY, task) : null;
      stop();
      if (to) void moveTask(task.id, to);
    },
    onPointerCancel: stop,
  };
  /** Whether a click is only the end of a drag. One from the keyboard never is. */
  const endsDrag = (e: { detail: number }) => dragged.current && e.detail > 0;
  return { ghost, handlers, endsDrag };
}

const taskCard = "flex items-start gap-2 rounded-lg border bg-bg px-3 py-2.5 text-left";

/** A task that was created and that nothing has worked on. Clicking it opens it, dragging it moves it to another group. */
function NewTask({ task }: { task: Task }) {
  const edit = useStore((s) => s.edit);
  const { ghost, handlers, endsDrag } = useTaskDrag(task);
  return (
    <>
      <button
        type="button"
        data-card
        {...handlers}
        onClick={(e) => endsDrag(e) || edit({ type: "task", id: task.id })}
        className={cn(taskCard, "w-full border-border transition-colors hover:border-border-strong", ghost && "opacity-40")}
      >
        <TaskText task={task} />
      </button>
      {ghost &&
        createPortal(
          <div aria-hidden className={cn(taskCard, "pointer-events-none fixed z-50 origin-top-left border-accent shadow-lg shadow-black/30")} style={ghost}>
            <TaskText task={task} />
          </div>,
          document.body,
        )}
    </>
  );
}

function TaskText({ task }: { task: Task }) {
  return (
    <>
      <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-fg-faint" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-[18px] font-medium break-words text-fg">{task.title}</span>
        {task.notes && <Markdown text={task.notes} className="mt-1 line-clamp-3 text-[12px] leading-[17px] text-fg-subtle" />}
      </span>
    </>
  );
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
  const shown = laneItems(items, area.id, filter, showResolved);
  const settled = items.filter((i) => i.areaId === area.id && i.state !== "open").length;
  const mine = tasks.filter((t) => t.areaId === area.id);
  const created = mine.filter((t) => t.status === "new");
  const running = mine.filter((t) => t.status === "running");
  const queued = mine.filter((t) => t.status === "queued").length;

  return (
    <Column id={`area-${area.id}`} spaceId={area.spaceId} areaId={area.id}>
      <button
        type="button"
        data-card
        aria-label={`Edit ${area.name}`}
        onClick={() => edit({ type: "area", id: area.id })}
        className="flex h-5 min-w-0 items-center gap-1.5 text-left text-[11px] font-semibold tracking-wide text-fg-subtle uppercase hover:text-fg"
      >
        <SourceIcon source={area.source} />
        <span className="truncate">{area.name}</span>
      </button>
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
        <NewTask key={task.id} task={task} />
      ))}
      {created.length === 0 && shown.length === 0 && running.length === 0 && queued === 0 && <div className="py-2 text-[12px] text-fg-faint">{mine.length ? "Nothing unresolved" : "No tasks yet"}</div>}
      {queued > 0 && (
        <div className={cn("flex items-center gap-1.5 text-[12px]", holding ? "text-warn" : "text-fg-faint")}>
          {holding ? <CirclePause className="size-3.5" /> : <Clock className="size-3.5" />}
          {plural(queued, "task")} {holding ? "held, the board is full" : "waiting"}
        </div>
      )}
      {settled > 0 && !showResolved && (
        <button type="button" data-card onClick={() => set({ showResolved: true })} className="self-start text-[12px] text-fg-faint hover:text-fg-muted">
          {settled} resolved or dismissed
        </button>
      )}
      <AddButton label="Add task" onClick={() => edit({ type: "task", spaceId: area.spaceId, areaId: area.id })} />
    </Column>
  );
}
