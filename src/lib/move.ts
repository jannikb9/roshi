import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { DRAG_FROM } from "../components/useDrag";
import { useStore, type Moving } from "../store";
import { boardPoint, noteBoxes, spaceBoxes, under } from "./layout";

/** Shows something as far from its place as it has been dragged. */
export const movedBy = (moving: Moving | null): CSSProperties | undefined => (moving ? { transform: `translate(${moving.dx}px, ${moving.dy}px)` } : undefined);

/**
 * Starts dragging a problem space, with the notes on it, or a note anywhere on the board. Unlike with
 * `useDrag` it moves along itself, and what's pressed can still be clicked. Esc leaves it where it was.
 */
export function startMove(press: ReactPointerEvent<HTMLElement>, what: { space: string } | { note: string }) {
  const on = press.target as Element;
  // With ⌃ it's a right click. Menus opened from in here are elsewhere on the page, and text being written is selected.
  if (press.button !== 0 || press.ctrlKey || !press.currentTarget.contains(on) || on.closest("textarea, [contenteditable]")) return;
  const world = press.currentTarget.closest<HTMLElement>("[data-world]")!;
  const from = boardPoint(world, press.clientX, press.clientY);
  const { set, arrange } = useStore.getState();
  let dragged = false;
  let moving: Omit<Moving, "dx" | "dy"> | null = null;

  /** Takes it to where the pointer is, and says how far that is. */
  const follow = (e: PointerEvent) => {
    const to = boardPoint(world, e.clientX, e.clientY);
    const by = { dx: to.x - from.x, dy: to.y - from.y };
    set({ moving: { ...moving!, ...by } });
    return by;
  };
  const drop = () => {
    moving = null;
    set({ moving: null });
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== press.pointerId) return;
    if (!dragged && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) >= DRAG_FROM) {
      dragged = true;
      const boxes = spaceBoxes();
      moving = "note" in what ? { space: null, notes: [what.note] } : { space: what.space, notes: noteBoxes().flatMap((n) => (under(n, boxes) === what.space ? n.id : [])) };
    }
    if (moving) follow(e);
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== press.pointerId) return;
    stop();
    if (!dragged) return;
    // The click that comes next is only the end of the drag.
    const ignore = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };
    window.addEventListener("click", ignore, true);
    setTimeout(() => window.removeEventListener("click", ignore, true));
    if (!moving) return;
    // Looked up again: the board may have been scrolled under a pointer that stood still.
    const { dx, dy } = follow(e);
    drop();
    const [boxes, id] = "note" in what ? [noteBoxes(), what.note] : [spaceBoxes(), what.space];
    const box = boxes.find((b) => b.id === id);
    if (!box) return;
    const to = { id, x: box.x + dx, y: box.y + dy };
    void arrange("note" in what ? { note: to } : { space: to });
  };
  const onCancel = () => {
    stop();
    drop();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!moving) return;
    // Nothing else on the board takes keys meanwhile.
    e.stopImmediatePropagation();
    if (e.key === "Escape") drop();
  };
  const stop = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKeyDown, true);
  };
  // On the window: a quick move leaves what was pressed before it's a drag.
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKeyDown, true);
}
