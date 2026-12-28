import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/utils";

/** How far the pointer goes before a press is a drag and no longer a click. */
export const DRAG_FROM = 5;

/**
 * Lets what gets the `handlers` be dragged over the board. `at` is the place at a point of the
 * window, or null where a drop changes nothing; `show` marks it, and is called with `dragging` false
 * when the drag is over. Esc leaves everything where it is.
 */
export function useDrag<Place>(on: { at: (x: number, y: number) => Place | null; show: (place: Place | null, dragging: boolean) => void; drop: (place: Place) => void }) {
  const latest = useRef(on);
  useEffect(() => void (latest.current = on));
  const press = useRef<{ x: number; y: number; left: number; top: number; width: number; scale: number } | null>(null);
  const dragged = useRef(false);
  const pressed = useRef<Element | null>(null);
  /** Where the copy under the pointer is, while there is one. */
  const [ghost, setGhost] = useState<CSSProperties | null>(null);
  const dragging = ghost !== null;

  const stop = useCallback(() => {
    press.current = null;
    setGhost(null);
    latest.current.show(null, false);
  }, []);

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
      pressed.current = e.target as Element;
      // With ⌃ it's a right click.
      if (e.button !== 0 || e.ctrlKey) return;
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
      on.show(on.at(e.clientX, e.clientY), true);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      // Looked up again: the board may have been scrolled under a pointer that stood still.
      const to = press.current && dragged.current ? on.at(e.clientX, e.clientY) : null;
      stop();
      if (to !== null) on.drop(to);
    },
    onPointerCancel: stop,
  };
  /** Whether a click is only the end of a drag. One from the keyboard never is. */
  const endsDrag = (e: { detail: number }) => dragged.current && e.detail > 0;
  /** What in it was clicked. The click itself doesn't say: capturing the pointer makes it one on the whole. */
  const clicked = (e: { detail: number; target: EventTarget }) => (e.detail > 0 && pressed.current) || (e.target as Element);
  return { ghost, handlers, endsDrag, clicked };
}

/** The copy under the pointer, at the board's zoom. */
export function Ghost({ style, className, children }: { style: CSSProperties; className?: string; children: ReactNode }) {
  return createPortal(
    <div aria-hidden className={cn(className, "pointer-events-none fixed z-50 origin-top-left border-accent shadow-lg shadow-black/30")} style={style}>
      {children}
    </div>,
    document.body,
  );
}
