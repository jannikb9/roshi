import { create } from "zustand";
import { api, isTauri } from "./lib/api";
import * as mock from "./mock";
import type { Area, Editing, Focus, Item, Kind, LogEntry, Severity, Space, Task } from "./types";

/**
 * Whether agents work on the board: only the sample ones, in a plain browser. How tasks run isn't
 * decided yet, so the app leaves out what controls and reports on agents.
 */
export const hasAgents = !isTauri;

/** How many tasks agents work on at once. */
export const MAX_RUNNING = 2;

/** Where a task can be put: a group, or with `null` the problem space's tasks in no group. */
export interface Place {
  spaceId: string;
  areaId: string | null;
}

interface State {
  spaces: Space[];
  areas: Area[];
  tasks: Task[];
  items: Item[];
  log: LogEntry[];
  /** Agents take a new task only while fewer items than this are unresolved. */
  limit: number;
  /** True while tasks wait because the board is full. */
  holding: boolean;
  paused: boolean;
  now: number;

  focus: Focus;
  /** Bumped to fly to the focus again (after panning away from it). */
  flight: number;
  filter: "all" | Kind;
  showResolved: boolean;
  logOpen: boolean;
  shortcutsOpen: boolean;
  editing: Editing | null;
  /** Where the task being dragged would go if it were dropped now. */
  dropAt: Place | null;
  /** Why a dragged task went back to where it was. */
  moveError: string | null;
  /** Why the board couldn't be read. */
  loadError: string | null;
  /** Problem spaces hidden from the sidebar, by id, until the Sections menu shows them again. */
  hiddenSections: Record<string, boolean>;

  load: () => Promise<void>;
  tick: () => void;
  focusBoard: () => void;
  focusSpace: (id: string) => void;
  focusItem: (id: string) => void;
  focusTask: (id: string) => void;
  /** Esc: from an item to its space, from a space to the board. */
  stepOut: () => void;
  stepItem: (by: 1 | -1) => void;
  stepSpace: (by: 1 | -1) => void;
  nextUnread: () => void;
  settle: (id: string, state: Item["state"]) => void;
  ask: (id: string, text: string) => void;
  /** Opens the dialog, or the one for a problem space while there's none to put anything in. */
  edit: (editing: Editing | null) => void;
  /** These save first and then show it; they reject with why when it can't be saved. */
  saveSpace: (id: string | null, name: string, question: string) => Promise<void>;
  deleteSpace: (id: string) => Promise<void>;
  /** The group holds exactly these of the tasks that can be grouped. */
  saveArea: (id: string | null, spaceId: string, name: string, taskIds: string[]) => Promise<void>;
  deleteArea: (id: string) => Promise<void>;
  saveTask: (id: string | null, spaceId: string, areaId: string | null, title: string, notes: string) => Promise<void>;
  /** Shows the task there at once, and puts it back if that can't be saved. */
  moveTask: (id: string, to: Place) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  setLimit: (limit: number) => void;
  toggleSection: (id: string) => void;
  showAllSections: () => void;
  set: (patch: Partial<Pick<State, "filter" | "showResolved" | "logOpen" | "shortcutsOpen" | "paused" | "dropAt" | "moveError">>) => void;
}

/** The tasks of a problem space that can be put in groups. The sample's others stay where they are, as what they found is in their group. */
export const groupableTasks = (tasks: Task[], spaceId: string): Task[] => tasks.filter((t) => t.spaceId === spaceId && t.status === "new");

let logId = 0;
let itemId = mock.items.length;

/** `list` with `saved` in place of the one it replaces, or at the end. */
const upsert = <T extends { id: string }>(list: T[], saved: T): T[] =>
  list.some((x) => x.id === saved.id) ? list.map((x) => (x.id === saved.id ? { ...x, ...saved } : x)) : [...list, saved];

const entry = (who: LogEntry["who"], command: string, note?: string, session?: string): LogEntry => ({
  id: ++logId,
  at: Date.now(),
  who,
  command,
  note,
  session,
});

/** The session a task runs in, as the log names it. */
const sessionOf = (task: Task) => (task.runner === "haiku" ? "api" : `session ${task.id.replace("t", "7f3a")}`);

const severityRank: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export const openCount = (items: Item[]) => items.filter((i) => i.state === "open").length;

/** An area's items as its lane lists them: problems by severity, then findings, oldest first. */
export function laneItems(items: Item[], areaId: string, filter: State["filter"], showResolved: boolean): Item[] {
  return items
    .filter((i) => i.areaId === areaId && (filter === "all" || i.kind === filter) && (showResolved || i.state === "open"))
    .sort(
      (a, b) =>
        Number(a.state !== "open") - Number(b.state !== "open") ||
        Number(a.kind === "finding") - Number(b.kind === "finding") ||
        severityRank[a.severity ?? "low"] - severityRank[b.severity ?? "low"] ||
        a.at - b.at,
    );
}

/** Every item on the board in reading order: space by space, lane by lane. J and K walk this. */
export function boardItems(s: Pick<State, "spaces" | "areas" | "items" | "filter" | "showResolved">): Item[] {
  return s.spaces.flatMap((space) =>
    s.areas.filter((a) => a.spaceId === space.id).flatMap((a) => laneItems(s.items, a.id, s.filter, s.showResolved)),
  );
}

export function spaceOfItem(s: Pick<State, "areas">, item: Item): string {
  return s.areas.find((a) => a.id === item.areaId)!.spaceId;
}

/** The space in focus, directly or through one of its items. */
export function focusedSpace(s: Pick<State, "focus" | "items" | "areas">): string | null {
  if (s.focus.type === "space") return s.focus.id;
  if (s.focus.type === "item") {
    const id = s.focus.id;
    const item = s.items.find((i) => i.id === id);
    return item ? spaceOfItem(s, item) : null;
  }
  return null;
}

const HOUR = 3_600_000;

export const useStore = create<State>((set, get) => ({
  spaces: [],
  areas: [],
  tasks: [],
  items: hasAgents ? mock.items : [],
  log: [
    { ...entry("claude", "roshi task next", "Watch sessions that leave at the delivery step", "session 7f3a2"), at: Date.now() - 0.6 * HOUR },
    { ...entry("claude", "roshi task next", "Place 12 orders with different carts", "session 7f3a5"), at: Date.now() - 0.9 * HOUR },
    { ...entry("claude", 'roshi problem add --severity high --seen 3/3 "A cart with 60 items shows nothing for 40 seconds after Pay"', "#7", "session 7f3a5"), at: Date.now() - 0.87 * HOUR },
    { ...entry("claude", "roshi progress 22/40", undefined, "session 7f3a2"), at: Date.now() - 60_000 },
  ].sort((a, b) => a.at - b.at),
  limit: 14,
  holding: false,
  paused: false,
  now: Date.now(),

  focus: { type: "board" },
  flight: 0,
  filter: "all",
  showResolved: false,
  logOpen: false,
  shortcutsOpen: false,
  editing: null,
  dropAt: null,
  moveError: null,
  loadError: null,
  hiddenSections: {},

  load: async () => {
    try {
      const board = await api.loadBoard();
      set((s) => ({ ...board, loadError: null, flight: s.flight + 1 }));
    } catch (e) {
      set({ loadError: String(e) });
    }
  },

  tick: () =>
    set((s) => {
      const now = Date.now();
      if (s.paused) return { now };
      let items = s.items;
      const log: LogEntry[] = [];
      const tasks = s.tasks.map((task) => {
        if (task.status !== "running" || !task.runner) return task;
        const done = task.done + 1;
        const session = sessionOf(task);
        for (const emit of task.emits) {
          if (emit.at !== done || !task.areaId) continue;
          if (emit.bump) {
            const known = items.find((i) => i.id === emit.bump);
            if (!known) continue;
            items = items.map((i) => (i === known ? { ...i, seen: i.seen + 1 } : i));
            log.push(entry(task.runner, `roshi problem add "${known.title}"`, undefined, session));
            log.push(entry("haiku", `merge → #${known.id.slice(1)}`, `Same as a known ${known.kind}: seen ${known.seen} → ${known.seen + 1}, no new card`, "api"));
          } else if (emit.item) {
            const id = `i${++itemId}`;
            items = [...items, { ...emit.item, id, areaId: task.areaId, taskId: task.id, state: "open", unread: true, at: now, thread: [] }];
            const flags = emit.item.kind === "problem" ? `--severity ${emit.item.severity}` : `--stat "${emit.item.stat?.value}"`;
            log.push(entry(task.runner, `roshi ${emit.item.kind} add ${flags} "${emit.item.title}"`, `#${id.slice(1)}`, session));
          }
        }
        if (done >= task.total) {
          log.push(entry(task.runner, "roshi done", task.title, session));
          return { ...task, done: task.total, status: "done" as const };
        }
        if (done % 5 === 0) log.push(entry(task.runner, `roshi progress ${done}/${task.total}`, undefined, session));
        return { ...task, done };
      });

      // Hand out the next task, unless the board is full.
      const open = openCount(items);
      const waiting = tasks.findIndex((t) => t.status === "queued");
      let holding = false;
      if (waiting >= 0 && tasks.filter((t) => t.status === "running").length < MAX_RUNNING) {
        if (open < s.limit) {
          const next = tasks[waiting];
          tasks[waiting] = { ...next, status: "running" };
          log.push(entry(next.runner ?? "claude", "roshi task next", next.title, sessionOf(next)));
        } else {
          holding = true;
          if (!s.holding) {
            const count = tasks.filter((t) => t.status === "queued").length;
            log.push(entry("roshi", "hold", `${open} of ${s.limit} unresolved. ${count} ${count === 1 ? "task waits" : "tasks wait"} until you resolve some.`));
          }
        }
      }
      return { now, items, tasks, holding, log: [...s.log, ...log].slice(-200) };
    }),

  focusBoard: () => set((s) => ({ focus: { type: "board" }, flight: s.flight + 1 })),
  focusSpace: (id) => set((s) => ({ focus: { type: "space", id }, flight: s.flight + 1 })),
  focusItem: (id) =>
    set((s) => ({
      focus: { type: "item", id },
      flight: s.flight + 1,
      items: s.items.map((i) => (i.id === id && i.unread ? { ...i, unread: false } : i)),
    })),
  focusTask: (id) => {
    const s = get();
    const task = s.tasks.find((t) => t.id === id)!;
    const first = boardItems(s).find((i) => i.taskId === id);
    if (first) s.focusItem(first.id);
    else s.focusSpace(task.spaceId);
  },
  stepOut: () => {
    const s = get();
    if (s.focus.type === "item") {
      const space = focusedSpace(s);
      if (space) return s.focusSpace(space);
    }
    s.focusBoard();
  },
  stepItem: (by) => {
    const s = get();
    const list = boardItems(s);
    if (!list.length) return;
    let index: number;
    if (s.focus.type === "item") {
      const id = s.focus.id;
      index = list.findIndex((i) => i.id === id) + by;
    } else {
      // From a space: its first item (or its last, going back). From the board: the first of all.
      const space = focusedSpace(s);
      const inSpace = list.filter((i) => space && spaceOfItem(s, i) === space);
      const target = inSpace.length ? (by === 1 ? inSpace[0] : inSpace[inSpace.length - 1]) : list[0];
      index = list.indexOf(target);
    }
    s.focusItem(list[(index + list.length) % list.length].id);
  },
  stepSpace: (by) => {
    const s = get();
    const current = focusedSpace(s);
    if (!s.spaces.length) return;
    const index = current ? s.spaces.findIndex((sp) => sp.id === current) + by : by === 1 ? 0 : s.spaces.length - 1;
    s.focusSpace(s.spaces[(index + s.spaces.length) % s.spaces.length].id);
  },
  nextUnread: () => {
    const s = get();
    const list = boardItems(s);
    const from = s.focus.type === "item" ? list.findIndex((i) => i.id === (s.focus as { id: string }).id) : -1;
    const next = [...list.slice(from + 1), ...list.slice(0, from + 1)].find((i) => i.unread);
    if (next) s.focusItem(next.id);
  },
  settle: (id, state) => {
    const s = get();
    const before = boardItems(s);
    const index = before.findIndex((i) => i.id === id);
    const items = s.items.map((i) => (i.id === id ? { ...i, state, unread: false } : i));
    set({ items });
    // Hidden once settled: move on to what took its place, staying in the space.
    if (state !== "open" && !s.showResolved && s.focus.type === "item" && s.focus.id === id) {
      const space = spaceOfItem(s, before[index]);
      const after = boardItems({ ...s, items });
      const next = [after[index], after[index - 1]].find((i) => i && spaceOfItem(s, i) === space);
      if (next) get().focusItem(next.id);
      else get().focusSpace(space);
    }
  },
  ask: (id, text) => {
    const item = get().items.find((i) => i.id === id)!;
    const task = get().tasks.find((t) => t.id === item.taskId)!;
    const say = (from: "you" | "agent", message: string) =>
      set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, thread: [...i.thread, { from, text: message, at: Date.now() }] } : i)) }));
    say("you", text);
    set((s) => ({ log: [...s.log, entry("roshi", `ask #${id.slice(1)} → ${sessionOf(task)}`, text)] }));
    setTimeout(() => {
      say("agent", "Sample reply. In the app, the session that reported this answers here with `roshi reply`, from what it saw. It answers the question and proposes nothing.");
      set((s) => ({ log: [...s.log, entry(task.runner ?? "claude", `roshi reply #${id.slice(1)}`, undefined, sessionOf(task))] }));
    }, 1800);
  },
  edit: (editing) => set((s) => ({ editing: editing && editing.type !== "space" && !s.spaces.length ? { type: "space" } : editing })),
  saveSpace: async (id, name, question) => {
    const space = await api.saveSpace(id, name, question);
    set((s) => ({ spaces: upsert(s.spaces, space) }));
    if (!id) get().focusSpace(space.id);
  },
  deleteSpace: async (id) => {
    await api.deleteSpace(id);
    const inFocus = focusedSpace(get()) === id;
    set((s) => ({
      spaces: s.spaces.filter((sp) => sp.id !== id),
      areas: s.areas.filter((a) => a.spaceId !== id),
      tasks: s.tasks.filter((t) => t.spaceId !== id),
      items: s.items.filter((i) => spaceOfItem(s, i) !== id),
      ...(inFocus && { focus: { type: "board" } }),
    }));
    if (inFocus) get().focusBoard();
  },
  saveArea: async (id, spaceId, name, taskIds) => {
    const area = await api.saveArea(id, spaceId, name, taskIds);
    const before = groupableTasks(get().tasks, spaceId);
    set((s) => ({
      areas: upsert(s.areas, area),
      tasks: s.tasks.map((t) => {
        if (!before.includes(t)) return t;
        return taskIds.includes(t.id) ? { ...t, areaId: area.id } : t.areaId === area.id ? { ...t, areaId: null } : t;
      }),
    }));
    if (!id) get().focusSpace(spaceId);
  },
  deleteArea: async (id) => {
    await api.deleteArea(id);
    const { focus, items, areas } = get();
    if (focus.type === "item" && items.find((i) => i.id === focus.id)?.areaId === id) get().focusSpace(areas.find((a) => a.id === id)!.spaceId);
    set((s) => ({
      areas: s.areas.filter((a) => a.id !== id),
      tasks: s.tasks.map((t) => (t.areaId === id ? { ...t, areaId: null } : t)),
      items: s.items.filter((i) => i.areaId !== id),
    }));
  },
  saveTask: async (id, spaceId, areaId, title, notes) => {
    const task = await api.saveTask(id, spaceId, areaId, title, notes);
    set((s) => ({ tasks: upsert(s.tasks, task) }));
    // The space may have grown out of view.
    const { focus } = get();
    if (focus.type === "space" && focus.id === spaceId) get().focusSpace(spaceId);
  },
  moveTask: async (id, to) => {
    const task = get().tasks.find((t) => t.id === id)!;
    const put = ({ spaceId, areaId }: Place) => set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, spaceId, areaId } : t)) }));
    put(to);
    set({ moveError: null });
    try {
      await api.saveTask(id, to.spaceId, to.areaId, task.title, task.notes ?? "");
    } catch (e) {
      put(task);
      set({ moveError: `“${task.title}” wasn't moved: ${e}` });
    }
  },
  deleteTask: async (id) => {
    await api.deleteTask(id);
    set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
  },
  setLimit: (limit) => set({ limit: Math.max(1, Math.min(40, limit)) }),
  toggleSection: (id) => set((s) => ({ hiddenSections: { ...s.hiddenSections, [id]: !s.hiddenSections[id] } })),
  showAllSections: () => set({ hiddenSections: {} }),
  set: (patch) => set(patch),
}));
