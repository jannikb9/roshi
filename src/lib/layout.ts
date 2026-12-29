import type { Point, Position } from "../types";

export interface Box extends Position {
  width: number;
  height: number;
}

/** What stays free above a problem space, for its label, which is larger the further out the board is zoomed. */
const ROOM = 72;

/** How wide a new note is, and how far its edge can be dragged. */
export const NOTE_WIDTH = 220;
export const NOTE_MIN_WIDTH = 140;
export const NOTE_MAX_WIDTH = 480;

const boxOf = (el: HTMLElement, id: string): Box => ({ id, x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });

/** Where every problem space is on the board now, whether you put it there or the board did. Neither zoom nor a drag under way changes that. */
export const spaceBoxes = (): Box[] => [...document.querySelectorAll<HTMLElement>("[data-world] section")].map((el) => boxOf(el, el.dataset.space!));

export const noteBoxes = (): Box[] => [...document.querySelectorAll<HTMLElement>("[data-world] [data-note]")].map((el) => boxOf(el, el.dataset.note!));

/**
 * How far down problem spaces go so that none covers another: one that has grown, or that was put over
 * another, pushes those below it. They're back once there is room again.
 */
export function pushes(boxes: Box[]): Map<string, number> {
  const placed: Box[] = [];
  const down = new Map<string, number>();
  for (const box of [...boxes].sort((a, b) => a.y - b.y)) {
    const above = placed.filter((p) => p.x < box.x + box.width && box.x < p.x + p.width);
    const y = Math.max(box.y, ...above.map((p) => p.y + p.height + ROOM));
    placed.push({ ...box, y });
    down.set(box.id, y - box.y);
  }
  return down;
}

/** The problem space a note is on, by a point on its first line, which goes where that goes. Where one has grown over another, it's the lower one's. The point is the same at any width, so that resizing a note doesn't put it on another. */
export function under(note: Point, boxes: Box[]): string | undefined {
  const [x, y] = [note.x + NOTE_WIDTH / 2, note.y + 20];
  return boxes.filter((b) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height).sort((a, b) => b.y - a.y)[0]?.id;
}

/** Where a point of the window is on the board, whose `world` may be zoomed and on its way somewhere. */
export function boardPoint(world: HTMLElement, x: number, y: number): Point {
  const box = world.getBoundingClientRect();
  const scale = box.width / world.offsetWidth;
  return { x: (x - box.left) / scale, y: (y - box.top) / scale };
}
