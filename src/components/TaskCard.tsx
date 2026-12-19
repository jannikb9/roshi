import { CircleDashed, Ellipsis } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/utils";
import { useStore, type Place } from "../store";
import type { Task } from "../types";
import { Editable } from "./Editable";
import { BoardMenu, DeleteItem, MenuLine } from "./LookMenu";
import { Markdown } from "./Markdown";
import { GroupIcon } from "./ui";

/** A column that tasks can be dropped in. */
export function Column({ id, spaceId, areaId, children }: Place & { id?: string; children: ReactNode }) {
  const over = useStore((s) => s.dropAt?.spaceId === spaceId && s.dropAt.areaId === areaId);
  return (
    <div id={id} data-column data-space={spaceId} data-area={areaId ?? undefined} className="relative flex w-[280px] shrink-0 flex-col gap-2.5">
      {over && <div className="pointer-events-none absolute -inset-2 rounded-xl border border-accent bg-accent/5" />}
      {children}
    </div>
  );
}

/** Where a task dropped in no group goes while there are none to make a column: over the header, so nothing moves under the pointer. */
export function NoGroupStrip({ spaceId }: { spaceId: string }) {
  const dragging = useStore((s) => s.dragging);
  const over = useStore((s) => s.dropAt?.spaceId === spaceId && s.dropAt.areaId === null);
  if (!dragging) return null;
  return (
    <div
      data-column
      data-space={spaceId}
      className={cn(
        "absolute inset-x-1.5 top-1 z-10 grid h-7 place-items-center rounded-xl border border-dashed bg-bg-raised text-[11px] font-semibold tracking-wide uppercase",
        over ? "border-accent text-accent" : "border-border-strong text-fg-subtle",
      )}
    >
      No group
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
  const updateTask = useStore((s) => s.updateTask);
  const press = useRef<{ x: number; y: number; left: number; top: number; width: number; scale: number } | null>(null);
  const dragged = useRef(false);
  /** Where the copy under the pointer is, while there is one. */
  const [ghost, setGhost] = useState<CSSProperties | null>(null);
  const dragging = ghost !== null;

  const stop = useCallback(() => {
    press.current = null;
    setGhost(null);
    set({ dragging: false, dropAt: null });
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
      set({ dragging: true, dropAt: placeAt(e.clientX, e.clientY, task) });
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      // Looked up again: the board may have been scrolled under a pointer that stood still.
      const to = press.current && dragged.current ? placeAt(e.clientX, e.clientY, task) : null;
      stop();
      if (to) void updateTask(task.id, to);
    },
    onPointerCancel: stop,
  };
  /** Whether a click is only the end of a drag. One from the keyboard never is. */
  const endsDrag = (e: { detail: number }) => dragged.current && e.detail > 0;
  return { ghost, handlers, endsDrag };
}

const card = "flex items-start gap-2 rounded-lg border bg-bg px-3 py-2.5 text-left";
const title = "text-[13px] leading-[18px] font-medium text-fg";
const notes = "mt-1 text-[12px] leading-[17px] text-fg-subtle";

/** A task that was created and that nothing has worked on. Clicking it writes in it, dragging it moves it to another group. */
export function TaskCard({ task }: { task: Task }) {
  const edit = useStore((s) => s.edit);
  const editing = useStore((s) => (s.editing?.type === "task" && s.editing.id === task.id ? s.editing : null));
  const { ghost, handlers, endsDrag } = useTaskDrag(task);
  if (editing) return <TaskEditor task={task} field={editing.field} fresh={editing.fresh} />;

  const open = (e: MouseEvent<HTMLElement>) => {
    if (endsDrag(e)) return;
    edit({ type: "task", id: task.id, field: (e.target as HTMLElement).closest("[data-notes]") ? "notes" : "title" });
  };
  return (
    <div className="group/task relative">
      <button type="button" data-card {...handlers} onClick={open} className={cn(card, "w-full border-border transition-colors hover:border-border-strong", ghost && "opacity-40")}>
        <TaskText task={task} />
      </button>
      <TaskMenu task={task} />
      {ghost &&
        createPortal(
          <div aria-hidden className={cn(card, "pointer-events-none fixed z-50 origin-top-left border-accent shadow-lg shadow-black/30")} style={ghost}>
            <TaskText task={task} />
          </div>,
          document.body,
        )}
    </div>
  );
}

function TaskText({ task }: { task: Task }) {
  return (
    <>
      <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-fg-faint" />
      <span className="min-w-0 flex-1">
        <span className={cn(title, "block break-words")}>{task.title}</span>
        {task.notes && (
          <span data-notes className="block">
            <Markdown text={task.notes} className={cn(notes, "line-clamp-3")} />
          </span>
        )}
      </span>
    </>
  );
}

/** The card with its title and details to write in. */
function TaskEditor({ task, field, fresh }: { task: Task; field: "title" | "notes"; fresh?: boolean }) {
  const edit = useStore((s) => s.edit);
  const update = useStore((s) => s.updateTask);
  const done = () => edit(null);
  return (
    <div data-card data-editor className={cn(card, "border-accent")}>
      <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-fg-faint" />
      <div className="flex min-w-0 flex-1 flex-col">
        <Editable label="Task" value={task.title} focus={field === "title"} fresh={fresh} onSave={(title) => void update(task.id, { title })} onDone={done} className={title} />
        <Editable label="Details" value={task.notes ?? ""} multiline placeholder="Add details" focus={field === "notes"} onSave={(notes) => void update(task.id, { notes })} onDone={done} className={notes} />
      </div>
    </div>
  );
}

/** What a task can have done to it besides writing in it: the other way to move it, and deleting it. */
function TaskMenu({ task }: { task: Task }) {
  const areas = useStore((s) => s.areas);
  const update = useStore((s) => s.updateTask);
  const remove = useStore((s) => s.deleteTask);
  const groups = areas.filter((a) => a.spaceId === task.spaceId && a.id !== task.areaId);
  const item = "flex h-7 w-full items-center gap-2 rounded px-1.5 text-left hover:bg-bg-hover hover:text-fg";
  return (
    <BoardMenu
      label={`More for ${task.title}`}
      trigger={<Ellipsis className="size-3.5" />}
      className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md bg-bg text-fg-subtle opacity-0 group-hover/task:opacity-100 hover:bg-bg-hover hover:text-fg focus-visible:opacity-100 data-[state=open]:opacity-100"
    >
      {(close) => {
        const move = (areaId: string | null) => {
          close();
          void update(task.id, { areaId });
        };
        return (
          <>
            {(groups.length > 0 || task.areaId) && (
              <>
                <h3 className="px-1.5 pb-1 text-[11px] font-medium text-fg-faint">Move to</h3>
                {groups.map((group) => (
                  <button key={group.id} type="button" onClick={() => move(group.id)} className={item}>
                    <GroupIcon group={group} />
                    <span className="truncate">{group.name}</span>
                  </button>
                ))}
                {task.areaId && (
                  <button type="button" onClick={() => move(null)} className={item}>
                    <CircleDashed className="size-3.5 text-fg-faint" />
                    No group
                  </button>
                )}
                <MenuLine />
              </>
            )}
            <DeleteItem label="Delete task" warning="This can't be undone." onDelete={() => void remove(task.id)} />
          </>
        );
      }}
    </BoardMenu>
  );
}
