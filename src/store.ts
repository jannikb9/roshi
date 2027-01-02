import { create } from "zustand";
import { api, isTauri, type Board } from "./lib/api";
import { NOTE_WIDTH, noteBoxes, pushes, spaceBoxes, under } from "./lib/layout";
import * as mock from "./mock";
import type { ActionItem, Area, Label, Due, DueOrder, Settings, SettingsSection, Editing, Focus, Item, Kind, LogEntry, Run, Schedule, Severity, Space, Status, Suggestion, Task, View, LinearConnection, LinearLocked, Note, Point, Position, Priority, Progress, Workspace } from "./types";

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

/** Where a group can be put in a problem space: before another group, or with `null` after all of them. */
export interface Slot {
  spaceId: string;
  before: string | null;
}

/** What's being dragged over the board, and how far it has come: a problem space with the notes on it, or a note. */
export interface Moving {
  space: string | null;
  notes: string[];
  dx: number;
  dy: number;
}

/** What's open among the due tasks: a run in progress or to review, or a task that waits for one. */
export type DueAt = { runId: string } | { taskId: string };

/** Where the workspace that was open last is kept, to open it again. */
const LAST_WORKSPACE = "workspace";
/** The ids of the workspaces that don't want to hear that Linear can be connected. An id is never used again. */
const LINEAR_DISMISSED = "roshi-linear-dismissed";

/** Something about to be deleted: what's asked, what goes with it, and what deletes it. */
export interface Deletion {
  title: string;
  text: string;
  onDelete: () => void;
}

interface State {
  workspaces: Workspace[];
  /** The one that's open. Everything below is what's in it. */
  workspace: string;
  /** While another one is being read. Nothing can be changed until it's there. */
  switching: boolean;
  workspacesOpen: boolean;
  spaces: Space[];
  areas: Area[];
  tasks: Task[];
  items: Item[];
  /** Every time a task was done, the latest first. */
  runs: Run[];
  actionItems: ActionItem[];
  notes: Note[];
  /** What's known of Linear in each workspace, and when Linear last said so. See `linearIn`. */
  linears: Record<string, { is: LinearState; at: number }>;
  /** The workspace whose login waits for the browser to come back from Linear. */
  linearWaiting: string | null;
  /** The workspaces whose tasks don't offer to connect Linear. */
  linearDismissed: string[];
  log: LogEntry[];
  /** Agents take a new task only while fewer items than this are unresolved. */
  limit: number;
  /** True while tasks wait because the board is full. */
  holding: boolean;
  paused: boolean;
  now: number;

  view: View;
  /** The problem space in focus is also the one the due tasks and action items are narrowed to. */
  focus: Focus;
  /** Only the action items that came from no problem space. */
  handWritten: boolean;
  /** Bumped to fly to the focus again (after panning away from it). */
  flight: number;
  filter: "all" | Kind;
  showResolved: boolean;
  logOpen: boolean;
  shortcutsOpen: boolean;
  /** Whether the dialog with the prompt that schedules an agent is open. */
  /** The workspace that an agent is being connected to. */
  connectOpen: string | null;
  editing: Editing | null;
  /** The task whose agent prompt is open in its dialog. */
  promptOf: string | null;
  /** The task whose schedule is open in its dialog. */
  scheduleOf: string | null;
  /** Set while the run history is open: of one task, or with `null` of all. It opens at a run, or at the latest. */
  history: { taskId: string | null; runId?: string } | null;
  settings: Settings;
  /** Those of the other workspaces, once Settings has shown them. See `settingsIn`. */
  otherSettings: Record<string, Settings>;
  /** What's due: the next first. Nothing until it's read. */
  due: Due | { error: string } | null;
  /** The run or the task that's open among the due tasks, or with `null` the first. */
  dueAt: DueAt | null;
  /** Whether the report that's open in the queue has the whole width, with the queue out of the way. */
  reading: boolean;
  /** Set while Settings is open, at that part. */
  settingsOf: SettingsSection | null;
  /** Set while the board is being saved as a revision, or while those saved are listed. */
  revisions: "save" | "list" | null;
  /** Whether the dialog with a new version, or without one, is open. */
  updateOpen: boolean;
  /** The action item that's open, or with `null` the first. The title of a `fresh` one is there to be typed over. */
  actionAt: { id: string; fresh?: boolean } | null;
  /** What's asked about before something is deleted. */
  deleting: Deletion | null;
  /** Whether a task is being dragged, and where it would go if it were dropped now. */
  dragging: boolean;
  dropAt: Place | null;
  /** Where the group being dragged would go. */
  dropSlot: Slot | null;
  moving: Moving | null;
  /** Why the last change was undone, or nothing was created. */
  saveError: string | null;
  /** Why the board couldn't be read. */
  loadError: string | null;
  /** Problem spaces hidden from the sidebar, by id, until the Sections menu shows them again. */
  hiddenSections: Record<string, boolean>;

  load: () => Promise<void>;
  /** Reads again which workspaces there are, and what waits in each. */
  loadWorkspaces: () => Promise<void>;
  openWorkspace: (id: string) => Promise<void>;
  /** Creates an empty one and opens it. */
  createWorkspace: (name: string) => Promise<void>;
  renameWorkspace: (id: string, name: string) => Promise<void>;
  /** With everything in it. If it's open, another one is opened first. */
  deleteWorkspace: (id: string) => Promise<void>;
  tick: () => void;
  /** These show a view, at one of what it lists if given. It shows all problem spaces if the one in focus would hide that. */
  showBoard: () => void;
  showDue: (at?: DueAt) => void;
  showActions: (id?: string) => void;
  showHandWritten: () => void;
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
  /** Starts writing something in place, or stops. */
  edit: (editing: Editing | null) => void;
  /** These create one with a name to type over. Without a problem space it's the one in focus, and while there's none at all, it's a problem space they create. */
  createSpace: (at?: Point) => Promise<void>;
  createArea: (spaceId?: string) => Promise<void>;
  createTask: (spaceId?: string, areaId?: string) => Promise<void>;
  createNote: (at: Point) => Promise<void>;
  /** These show the change at once, and undo it if it can't be saved. */
  /**
   * Puts a problem space, with the notes on it, or a note somewhere on the board. From the first time
   * on, everything stays where it is then, instead of being laid out by the board.
   */
  arrange: (to?: { space?: Position; note?: Position }) => Promise<void>;
  updateNote: (id: string, change: Partial<Pick<Note, "text" | "color" | "width">>) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  updateSpace: (id: string, change: Partial<Pick<Space, "name" | "question" | "color">>) => Promise<void>;
  updateArea: (id: string, change: Partial<Pick<Area, "name" | "icon" | "color">>) => Promise<void>;
  /** Takes its tasks along. */
  /** Puts a topic before another in the sidebar, or with `null` after all of them. */
  moveSpace: (id: string, before: string | null) => Promise<void>;
  moveArea: (id: string, to: Slot) => Promise<void>;
  updateTask: (id: string, change: Partial<Pick<Task, "spaceId" | "areaId" | "title" | "notes" | "agentPrompt">>) => Promise<void>;
  deleteSpace: (id: string) => Promise<void>;
  deleteArea: (id: string) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  createActionItem: () => Promise<void>;
  loadDue: () => Promise<void>;
  setDueOrder: (order: DueOrder) => Promise<void>;
  /** Gives a task times of its own, or with `null` puts it in the queue. */
  setTaskSchedule: (id: string, schedule: Schedule | null) => Promise<void>;
  /** What to tell a task's next run, and only that one. */
  setTaskMessage: (id: string, message: string) => Promise<void>;
  /** Has a task's runs suggest no tasks, or lets them again. */
  setTaskNoSuggestions: (id: string, noSuggestions: boolean) => Promise<void>;
  /** Keeps a task from agents, or gives it back to them. */
  setTaskDisabled: (id: string, disabled: boolean) => Promise<void>;
  /** Reads the settings of a workspace that isn't open. */
  loadSettings: (of: string) => Promise<void>;
  setRunLimit: (of: string, limit: number) => Promise<void>;
  setRunExpiry: (of: string, minutes: number) => Promise<void>;
  /** Forgets the scheduled agent, which goes on until its schedule is deleted in Claude. */
  forgetAgent: (of: string) => Promise<void>;
  /** Marks what came out of a run as looked at, which closes it, or not. */
  setRunReviewed: (id: string, reviewed: boolean) => Promise<void>;
  /** Marks what came out of a run as useful, or not. */
  setRunUseful: (id: string, useful: boolean) => Promise<void>;
  /** Puts the due tasks in this order, which makes it your own. */
  arrangeDue: (ids: string[]) => Promise<void>;
  /** Reads again what agents change: the runs, the messages that those took, and the scheduled agent. */
  refreshRuns: () => Promise<void>;
  /** Does something once the changes under way are saved, as whatever reads the whole board must. */
  afterChanges: <T>(work: () => Promise<T>) => Promise<T>;
  /** These fail with what to say about it. The last two replace the board, which is saved as a revision first. */
  saveRevision: (name: string) => Promise<void>;
  restoreRevision: (id: string) => Promise<void>;
  /** Puts an exported board in place of a workspace's, and opens that one. */
  importBoard: (path: string, into: string) => Promise<void>;
  /** Creates a workspace with an exported board in it, and opens it. */
  importWorkspace: (path: string, name: string) => Promise<void>;
  /** Makes an action item of what an agent suggested. */
  addSuggestion: (suggestion: Suggestion) => Promise<void>;
  updateActionItem: (id: string, change: Partial<Pick<ActionItem, "title" | "description" | "priority">>) => Promise<void>;
  setActionItemProgress: (id: string, progress: Progress) => Promise<void>;
  setActionItemLabels: (id: string, labels: Label[]) => Promise<void>;
  deleteActionItem: (id: string) => Promise<void>;
  /** Only with `ask` may macOS ask for the keychain's password: Roshi says first that it will. */
  loadLinear: (of: string, ask?: boolean) => Promise<void>;
  /** As `loadLinear`, but what's known of Linear is good for a day, and stays if Linear can't be reached. */
  freshenLinear: (of: string) => Promise<void>;
  /** These fail with what to say about it. */
  setLinearTeam: (of: string, id: string) => Promise<void>;
  /** What new tickets get: with `null`, the status that Linear gives them, and their action item's priority. */
  setLinearStatus: (of: string, status: Status | null) => Promise<void>;
  setLinearPriority: (of: string, priority: Priority | null) => Promise<void>;
  connectLinear: (of: string, key: string) => Promise<void>;
  loginLinear: (of: string) => Promise<void>;
  cancelLinearLogin: () => void;
  /** Stops the open workspace's tasks from offering to connect Linear. Settings still does. */
  dismissLinear: () => void;
  disconnectLinear: (of: string, ask?: boolean) => Promise<void>;
  createTicket: (id: string, teamId: string) => Promise<void>;
  setLimit: (limit: number) => void;
  toggleSection: (id: string) => void;
  showAllSections: () => void;
  set: (patch: Partial<Pick<State, "workspacesOpen" | "filter" | "showResolved" | "logOpen" | "shortcutsOpen" | "connectOpen" | "promptOf" | "scheduleOf" | "history" | "dueAt" | "reading" | "actionAt" | "settingsOf" | "revisions" | "updateOpen" | "deleting" | "paused" | "dragging" | "dropAt" | "dropSlot" | "moving" | "saveError">>) => void;
}

/** One after the other, so that of two changes in a row the second is what's kept. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work);
  last = next.catch(() => {});
  return next;
}

/** The board with a group and its tasks put somewhere else. The groups of a problem space are in the order they have in `areas`. */
function withMoved(s: Pick<State, "areas" | "tasks">, id: string, { spaceId, before }: Slot): Pick<State, "areas" | "tasks"> {
  const area = s.areas.find((a) => a.id === id);
  if (!area) return s;
  const areas = s.areas.filter((a) => a.id !== id);
  const index = areas.findIndex((a) => a.id === before);
  areas.splice(index < 0 ? areas.length : index, 0, { ...area, spaceId });
  return { areas, tasks: s.tasks.map((t) => (t.areaId === id ? { ...t, spaceId } : t)) };
}

/** The topics with one put before another, or with `null` after all of them. */
function withMovedSpace(spaces: Space[], id: string, before: string | null): Space[] {
  const space = spaces.find((sp) => sp.id === id);
  if (!space) return spaces;
  const rest = spaces.filter((sp) => sp.id !== id);
  const index = rest.findIndex((sp) => sp.id === before);
  rest.splice(index < 0 ? rest.length : index, 0, space);
  return rest;
}

let logId = 0;
let itemId = mock.items.length;
let runId = mock.runs.length;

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

/** The run that suggested an action item and the task it was of, unless the item was written by hand or the task is gone. */
export function sourceOf(s: Pick<State, "runs" | "tasks">, item: Pick<ActionItem, "suggestionId">): { run: Run; task: Task } | null {
  const run = item.suggestionId === null ? undefined : s.runs.find((r) => r.suggestions.some((suggestion) => suggestion.id === item.suggestionId));
  const task = run && s.tasks.find((t) => t.id === run.taskId);
  return task ? { run, task } : null;
}

const HOUR = 3_600_000;

/** Between a new problem space and those above it, as much as where the board lays them out. */
const SPACE_GAP = 96;

/** Which reading of the due tasks is the latest: one that comes back after a later one is dropped. */
let dueAsked = 0;

/** Which reading of Linear is the latest in each workspace, as with the due tasks. */
const linearAsked: Record<string, number> = {};

/** Linear's teams, or with `null` that it isn't connected. */
export type LinearState = LinearConnection | LinearLocked | { teams: null } | { error: string };

/** What Linear is in a workspace, or nothing while that isn't known. */
export const linearIn = (s: Pick<State, "linears">, of: string): LinearState | null => s.linears[of]?.is ?? null;

/** A workspace's settings, or nothing until they're read. */
export const settingsIn = (s: Pick<State, "workspace" | "settings" | "otherSettings">, of: string): Settings | null => (of === s.workspace ? s.settings : (s.otherSettings[of] ?? null));

/** Counts logins to Linear, so that only the last one says how it went. */
let linearLogins = 0;

export const useStore = create<State>((set, get) => {
  /** What `save` made, or nothing once the board has said why. */
  const created = async <T,>(save: () => Promise<T>): Promise<T | null> => {
    set({ saveError: null });
    try {
      return await inTurn(save);
    } catch (e) {
      set({ saveError: `Nothing was created: ${e}` });
      return null;
    }
  };
  const deleted = async (remove: () => Promise<void>): Promise<boolean> => {
    set({ saveError: null });
    try {
      await inTurn(remove);
      return true;
    } catch (e) {
      set({ saveError: `Nothing was deleted: ${e}` });
      return false;
    }
  };
  /** What Linear is from now on, whatever was still being read. */
  const linearIs = (of: string, is: LinearState) => {
    linearAsked[of] = (linearAsked[of] ?? 0) + 1;
    set((s) => ({ linears: { ...s.linears, [of]: { is, at: Date.now() } } }));
  };
  const readLinear = async (of: string, ask: boolean, keep: boolean) => {
    const asked = (linearAsked[of] = (linearAsked[of] ?? 0) + 1);
    try {
      const linear = (await api.linearTeams(of, ask)) ?? { teams: null };
      if (asked === linearAsked[of]) linearIs(of, linear);
    } catch (e) {
      if (asked === linearAsked[of] && !keep) linearIs(of, { error: String(e) });
    }
  };
  const putSettings = (of: string, change: Partial<Settings>) =>
    set((s) => {
      const settings = settingsIn(s, of);
      if (!settings) return s;
      const next = { ...settings, ...change };
      return of === s.workspace ? { settings: next } : { otherSettings: { ...s.otherSettings, [of]: next } };
    });
  /** Changes a workspace's settings, and what's due if it's the one that's open. */
  const changeSettings = async (of: string, change: Partial<Settings>, save: () => Promise<Due | void>, failed: string) => {
    const before = settingsIn(get(), of);
    if (!before) return;
    const back = Object.fromEntries(Object.keys(change).map((k) => [k, before[k as keyof Settings]])) as Partial<Settings>;
    putSettings(of, change);
    set({ saveError: null });
    try {
      const due = await inTurn(save);
      if (due && of === get().workspace) set({ due });
    } catch (e) {
      putSettings(of, back);
      set({ saveError: `${failed}: ${e}` });
    }
  };
  const update = async <K extends "spaces" | "areas" | "tasks" | "actionItems" | "notes", Row extends State[K][number]>(key: K, id: string, change: Partial<Row>, save: (row: Row) => Promise<unknown>) => {
    const find = () => (get()[key] as Row[]).find((row) => row.id === id);
    const put = (part: Partial<Row>) => set((s) => ({ [key]: (s[key] as Row[]).map((row) => (row.id === id ? { ...row, ...part } : row)) }) as Partial<State>);
    const row = find();
    // Deleted while its name was still being written.
    if (!row) return;
    const before = Object.fromEntries(Object.keys(change).map((k) => [k, row[k as keyof Row]])) as Partial<Row>;
    put(change);
    set({ saveError: null });
    try {
      await inTurn(async () => {
        const now = find();
        if (now) await save(now);
      });
    } catch (e) {
      put(before);
      set({ saveError: `${"text" in row ? "The note" : `“${"title" in row ? row.title : row.name}”`} wasn't changed: ${e}` });
    }
  };

  /** Shows a board that took the place of the one there was, of which nothing can stay open. */
  const replace = async (work: () => Promise<Board>) => {
    const board = await inTurn(work);
    // The sample's problems and findings aren't part of the board: they come with the groups they're in.
    const items = hasAgents ? mock.items.filter((i) => board.areas.some((a) => a.id === i.areaId)) : [];
    set({ ...board, items, loadError: null, saveError: null, editing: null, promptOf: null, scheduleOf: null, history: null, dueAt: null, reading: false, actionAt: null });
    get().focusBoard();
  };

  /** Puts another workspace in place of the one that's open. Fails if it can't be read, and then changes nothing. */
  const enter = async (id: string) => {
    // What's being written is part of the workspace that's left.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    set({ switching: true, saveError: null });
    try {
      // In turn, so that the changes under way are still saved where they were made.
      await inTurn(async () => {
        const board = await api.openWorkspace(id, get());
        set((s) => ({
          ...board,
          workspace: id,
          loadError: null,
          due: null,
          // They may be changed here from now on.
          otherSettings: {},
          focus: { type: "board" },
          handWritten: false,
          flight: s.flight + 1,
          filter: "all",
          editing: null,
          promptOf: null,
          scheduleOf: null,
          history: null,
          dueAt: null,
          reading: false,
          actionAt: null,
          dragging: false,
          dropAt: null,
          dropSlot: null,
          moving: null,
          hiddenSections: {},
          holding: false,
        }));
      });
      localStorage.setItem(LAST_WORKSPACE, id);
    } finally {
      set({ switching: false });
    }
  };

  return {
  workspaces: [],
  workspace: "1",
  switching: false,
  workspacesOpen: false,
  spaces: [],
  areas: [],
  tasks: [],
  items: hasAgents ? mock.items : [],
  runs: [],
  actionItems: [],
  notes: [],
  linears: {},
  linearWaiting: null,
  linearDismissed: JSON.parse(localStorage.getItem(LINEAR_DISMISSED) ?? "[]") as string[],
  log: [
    { ...entry("claude", "roshi routine next", "Watch sessions that leave at the delivery step", "session 7f3a2"), at: Date.now() - 0.6 * HOUR },
    { ...entry("claude", "roshi routine next", "Place 12 orders with different carts", "session 7f3a5"), at: Date.now() - 0.9 * HOUR },
    { ...entry("claude", 'roshi problem add --severity high --seen 3/3 "A cart with 60 items shows nothing for 40 seconds after Pay"', "#7", "session 7f3a5"), at: Date.now() - 0.87 * HOUR },
    { ...entry("claude", "roshi progress 22/40", undefined, "session 7f3a2"), at: Date.now() - 60_000 },
  ].sort((a, b) => a.at - b.at),
  limit: 14,
  holding: false,
  paused: false,
  now: Date.now(),

  view: "board",
  focus: { type: "board" },
  handWritten: false,
  flight: 0,
  filter: "all",
  showResolved: false,
  logOpen: false,
  shortcutsOpen: false,
  connectOpen: null,
  editing: null,
  promptOf: null,
  scheduleOf: null,
  history: null,
  dueAt: null,
  reading: false,
  actionAt: null,
  settings: { runLimit: 5, runExpiryMinutes: 240 },
  otherSettings: {},
  due: null,
  settingsOf: null,
  revisions: null,
  updateOpen: false,
  deleting: null,
  dragging: false,
  dropAt: null,
  dropSlot: null,
  moving: null,
  saveError: null,
  loadError: null,
  hiddenSections: {},

  load: async () => {
    try {
      const workspaces = await api.workspaces();
      set({ workspaces });
      const last = isTauri ? localStorage.getItem(LAST_WORKSPACE) : null;
      const { id } = workspaces.find((w) => w.id === last) ?? workspaces[0];
      if (id !== get().workspace) return await enter(id);
      const board = await api.loadBoard();
      set((s) => ({ ...board, loadError: null, flight: s.flight + 1 }));
    } catch (e) {
      set({ loadError: String(e) });
    }
  },
  loadWorkspaces: async () => {
    try {
      set({ workspaces: await api.workspaces() });
    } catch {
      // The next change tries again.
    }
  },
  openWorkspace: async (id) => {
    if (id === get().workspace || get().switching) return;
    try {
      await enter(id);
      void get().loadWorkspaces();
    } catch (e) {
      set({ saveError: `Couldn't open that workspace: ${e}` });
    }
  },
  createWorkspace: async (name) => {
    const workspace = await created(() => api.saveWorkspace(null, name));
    if (!workspace) return;
    set((s) => ({ view: "board", workspaces: [...s.workspaces, workspace] }));
    await get().openWorkspace(workspace.id);
  },
  renameWorkspace: async (id, name) => {
    const rename = (name: string) => set((s) => ({ workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, name } : w)) }));
    const before = get().workspaces.find((w) => w.id === id)!.name;
    rename(name);
    set({ saveError: null });
    try {
      await inTurn(() => api.saveWorkspace(id, name));
    } catch (e) {
      rename(before);
      set({ saveError: `The workspace wasn't renamed: ${e}` });
    }
  },
  deleteWorkspace: async (id) => {
    const { workspaces, workspace } = get();
    const next = workspaces.find((w) => w.id !== id);
    if (!next) return;
    if (id === workspace) await get().openWorkspace(next.id);
    // It couldn't be left, and has said why.
    if (get().workspace === id) return;
    await deleted(() => api.deleteWorkspace(id));
    await get().loadWorkspaces();
  },

  tick: () =>
    set((s) => {
      const now = Date.now();
      if (s.paused) return { now };
      let { items, runs } = s;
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
          runs = runs.map((r) => (r.taskId === task.id && r.completedAt === null ? { ...r, completedAt: now, result: `Sample result. All ${task.total} ${task.unit} are done, and what was seen is on the board.` } : r));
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
          tasks[waiting] = { ...next, status: "running", message: "" };
          log.push(entry(next.runner ?? "claude", "roshi routine next", next.title, sessionOf(next)));
          runs = [{ id: `r${++runId}`, taskId: next.id, model: mock.modelOf[next.runner ?? "claude"], message: next.message, result: "", startedAt: now, completedAt: null, reviewedAt: null, useful: false, memory: null, artifacts: [], suggestions: [] }, ...runs];
        } else {
          holding = true;
          if (!s.holding) {
            const count = tasks.filter((t) => t.status === "queued").length;
            log.push(entry("roshi", "hold", `${open} of ${s.limit} unresolved. ${count} ${count === 1 ? "routine waits" : "routines wait"} until you resolve some.`));
          }
        }
      }
      return { now, items, tasks, runs, holding, log: [...s.log, ...log].slice(-200) };
    }),

  showBoard: () => set({ view: "board", handWritten: false }),
  showDue: (at) => {
    const s = get();
    const taskId = at && ("taskId" in at ? at.taskId : s.runs.find((r) => r.id === at.runId)?.taskId);
    const inFocus = focusedSpace(s);
    if (taskId && inFocus && s.tasks.find((t) => t.id === taskId)?.spaceId !== inFocus) s.focusBoard();
    set({ view: "due", handWritten: false, history: null, reading: false, ...(at && { dueAt: at }) });
  },
  showActions: (id) => {
    const s = get();
    const item = s.actionItems.find((a) => a.id === id);
    const inFocus = focusedSpace(s);
    if (item && ((inFocus && sourceOf(s, item)?.task.spaceId !== inFocus) || s.handWritten)) s.focusBoard();
    set({ view: "actions", history: null, ...(item && { actionAt: { id: item.id } }) });
  },
  showHandWritten: () => {
    get().focusBoard();
    set({ handWritten: true });
  },
  focusBoard: () => set((s) => ({ focus: { type: "board" }, handWritten: false, flight: s.flight + 1 })),
  focusSpace: (id) => set((s) => ({ focus: { type: "space", id }, handWritten: false, flight: s.flight + 1 })),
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
    if (s.view === "due" && s.reading) return set({ reading: false });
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
  edit: (editing) => set({ editing }),
  createSpace: async (at) => {
    const space = await created(() => api.saveSpace(null, { name: "New topic", question: "", color: "gray" }));
    if (!space) return;
    const boxes = spaceBoxes();
    // Once they're where you put them, a new one goes below them all.
    if (!at && boxes.length && get().spaces.some((sp) => sp.x !== null)) {
      at = { x: Math.min(...boxes.map((b) => b.x)), y: Math.max(...boxes.map((b) => b.y + b.height)) + SPACE_GAP };
    }
    set((s) => ({ view: "board", spaces: [...s.spaces, space], editing: { type: "space", id: space.id, field: "name", fresh: true } }));
    if (at) void get().arrange({ space: { id: space.id, ...at } });
    get().focusSpace(space.id);
  },
  createNote: async (at) => {
    const note = await created(() => api.saveNote(null, { text: "", color: "amber", x: Math.round(at.x), y: Math.round(at.y), width: NOTE_WIDTH }));
    if (!note) return;
    set((s) => ({ view: "board", notes: [...s.notes, note], editing: { type: "note", id: note.id, fresh: true } }));
    // It's next to or on something, which mustn't be laid out elsewhere when another one grows.
    void get().arrange();
  },
  arrange: async (to = {}) => {
    const before = get();
    // As they are on screen, which is further down than where they were put if something pushes them.
    const boxes = spaceBoxes();
    const after = boxes.map((b) => (b.id === to.space?.id ? { ...b, ...to.space } : b));
    const down = pushes(after);
    const spaceTo = new Map(after.map((b) => [b.id, { x: b.x, y: b.y + down.get(b.id)! }]));
    // One that was just created, and isn't on screen yet.
    if (to.space && !spaceTo.has(to.space.id)) spaceTo.set(to.space.id, to.space);
    const noteTo = new Map(
      noteBoxes().map((n) => {
        if (n.id === to.note?.id) return [n.id, to.note];
        const on = boxes.find((b) => b.id === under(n, boxes));
        const now = on && spaceTo.get(on.id)!;
        return [n.id, { x: n.x + (now ? now.x - on.x : 0), y: n.y + (now ? now.y - on.y : 0) }];
      }),
    );
    const moved = (all: { id: string; x: number | null; y: number | null }[], to: Map<string, Point>) =>
      all.flatMap(({ id, x, y }) => {
        const at = to.get(id);
        const next = at && { id, x: Math.round(at.x), y: Math.round(at.y) };
        return next && (next.x !== x || next.y !== y) ? next : [];
      });
    const [spaces, notes] = [moved(before.spaces, spaceTo), moved(before.notes, noteTo)];
    if (!spaces.length && !notes.length) return;
    const put = (spaces: Pick<Space, "id" | "x" | "y">[], notes: Position[]) =>
      set((s) => ({
        spaces: s.spaces.map((sp) => ({ ...sp, ...spaces.find((p) => p.id === sp.id) })),
        notes: s.notes.map((n) => ({ ...n, ...notes.find((p) => p.id === n.id) })),
      }));
    put(spaces, notes);
    set({ saveError: null });
    try {
      await inTurn(() => api.arrange(spaces, notes));
    } catch (e) {
      put(
        before.spaces.filter((sp) => spaces.some((p) => p.id === sp.id)).map(({ id, x, y }) => ({ id, x, y })),
        before.notes.filter((n) => notes.some((p) => p.id === n.id)).map(({ id, x, y }) => ({ id, x, y })),
      );
      set({ saveError: `Nothing was moved: ${e}` });
    }
  },
  updateNote: (id, change) => update("notes", id, change, (note) => api.saveNote(id, note)),
  deleteNote: async (id) => {
    if (await deleted(() => api.deleteNote(id))) set((s) => ({ notes: s.notes.filter((n) => n.id !== id) }));
  },
  createArea: async (given) => {
    const spaceId = given ?? focusedSpace(get()) ?? get().spaces[0]?.id;
    if (!spaceId) return get().createSpace();
    const area = await created(() => api.saveArea(null, { spaceId, name: "New group", icon: "layers", color: "gray" }));
    if (area) set((s) => ({ view: "board", areas: [...s.areas, area], editing: { type: "area", id: area.id, fresh: true } }));
  },
  createTask: async (given, areaId) => {
    const spaceId = given ?? focusedSpace(get()) ?? get().spaces[0]?.id;
    if (!spaceId) return get().createSpace();
    const task = await created(() => api.saveTask(null, { spaceId, areaId: areaId ?? null, title: "New routine", notes: "", schedule: null, disabled: false, noSuggestions: false }));
    if (task) set((s) => ({ view: "board", tasks: [...s.tasks, task], editing: { type: "task", id: task.id, field: "title", fresh: true } }));
  },
  updateSpace: (id, change) => update("spaces", id, change, (space) => api.saveSpace(id, space)),
  updateArea: (id, change) => update("areas", id, change, (area) => api.saveArea(id, area)),
  moveSpace: async (id, before) => {
    const { spaces } = get();
    const index = spaces.findIndex((sp) => sp.id === id);
    if (index < 0) return;
    const back = spaces[index + 1]?.id ?? null;
    set((s) => ({ spaces: withMovedSpace(s.spaces, id, before), saveError: null }));
    try {
      await inTurn(() => api.moveSpace(id, before));
    } catch (e) {
      set((s) => ({ spaces: withMovedSpace(s.spaces, id, back), saveError: `“${spaces[index].name}” wasn't moved: ${e}` }));
    }
  },
  moveArea: async (id, to) => {
    const { areas } = get();
    const area = areas.find((a) => a.id === id);
    if (!area) return;
    const mates = areas.filter((a) => a.spaceId === area.spaceId);
    const back: Slot = { spaceId: area.spaceId, before: mates[mates.indexOf(area) + 1]?.id ?? null };
    set((s) => ({ ...withMoved(s, id, to), saveError: null }));
    try {
      await inTurn(() => api.moveArea(id, to));
    } catch (e) {
      set((s) => ({ ...withMoved(s, id, back), saveError: `“${area.name}” wasn't moved: ${e}` }));
    }
  },
  setTaskSchedule: (id, schedule) => update("tasks", id, { schedule }, () => api.setTaskSchedule(id, schedule)),
  setTaskMessage: (id, message) => update("tasks", id, { message }, () => api.setTaskMessage(id, message)),
  setTaskDisabled: (id, disabled) => update("tasks", id, { disabled }, () => api.setTaskDisabled(id, disabled)),
  setTaskNoSuggestions: (id, noSuggestions) => update("tasks", id, { noSuggestions }, () => api.setTaskNoSuggestions(id, noSuggestions)),
  updateTask: (id, change) => update("tasks", id, change, (task) => api.saveTask(id, task)),
  deleteSpace: async (id) => {
    if (!(await deleted(() => api.deleteSpace(id)))) return;
    const inFocus = focusedSpace(get()) === id;
    set((s) => ({
      spaces: s.spaces.filter((sp) => sp.id !== id),
      areas: s.areas.filter((a) => a.spaceId !== id),
      tasks: s.tasks.filter((t) => t.spaceId !== id),
      items: s.items.filter((i) => spaceOfItem(s, i) !== id),
      runs: s.runs.filter((r) => s.tasks.find((t) => t.id === r.taskId)?.spaceId !== id),
      ...(inFocus && { focus: { type: "board" } }),
    }));
    if (inFocus) get().focusBoard();
  },
  deleteArea: async (id) => {
    if (!(await deleted(() => api.deleteArea(id)))) return;
    const { focus, items, areas } = get();
    if (focus.type === "item" && items.find((i) => i.id === focus.id)?.areaId === id) get().focusSpace(areas.find((a) => a.id === id)!.spaceId);
    set((s) => ({
      areas: s.areas.filter((a) => a.id !== id),
      tasks: s.tasks.map((t) => (t.areaId === id ? { ...t, areaId: null } : t)),
      items: s.items.filter((i) => i.areaId !== id),
    }));
  },
  deleteTask: async (id) => {
    if (await deleted(() => api.deleteTask(id))) set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id), runs: s.runs.filter((r) => r.taskId !== id) }));
  },
  loadDue: async () => {
    const asked = ++dueAsked;
    try {
      // In turn, so that it knows of the changes under way.
      const due = await inTurn(() => api.dueTasks(get()));
      if (asked === dueAsked) set({ due });
    } catch (e) {
      if (asked === dueAsked) set({ due: { error: String(e) } });
    }
  },
  setDueOrder: async (order) => {
    const asked = ++dueAsked;
    try {
      const due = await inTurn(() => api.setDueOrder(order, get()));
      if (asked === dueAsked) set({ due });
    } catch (e) {
      set({ saveError: `Couldn't change the order: ${e}` });
    }
  },
  loadSettings: async (of) => {
    try {
      const settings = await inTurn(() => api.settings(of));
      if (of !== get().workspace) set((s) => ({ otherSettings: { ...s.otherSettings, [of]: settings } }));
    } catch (e) {
      set({ saveError: `Couldn't read that workspace's settings: ${e}` });
    }
  },
  setRunLimit: (of, runLimit) => changeSettings(of, { runLimit }, () => api.setRunLimit(of, runLimit, get()), "Couldn't change how many runs may be open"),
  setRunExpiry: (of, runExpiryMinutes) => changeSettings(of, { runExpiryMinutes }, () => api.setRunExpiry(of, runExpiryMinutes, get()), "Couldn't change when runs expire"),
  forgetAgent: (of) => changeSettings(of, { agent: null }, () => api.forgetAgent(of), "Couldn't disconnect the agent"),
  setRunReviewed: async (id, reviewed) => {
    const change = (reviewedAt: number | null) => set((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, reviewedAt } : r)) }));
    const before = get().runs.find((r) => r.id === id)?.reviewedAt ?? null;
    change(reviewed ? Date.now() : null);
    try {
      await inTurn(() => api.setRunReviewed(id, reviewed));
    } catch (e) {
      change(before);
      set({ saveError: `Couldn't keep that: ${e}` });
    }
  },
  setRunUseful: async (id, useful) => {
    const change = (useful: boolean) => set((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, useful } : r)) }));
    change(useful);
    try {
      await inTurn(() => api.setRunUseful(id, useful));
    } catch (e) {
      change(!useful);
      set({ saveError: `Couldn't keep that: ${e}` });
    }
  },
  arrangeDue: async (ids) => {
    const before = get().due;
    if (!before || "error" in before) return;
    const asked = ++dueAsked;
    const tasks = ids.map((id) => before.tasks.find((t) => t.taskId === id)!).map((t) => ({ ...t, explores: false }));
    set({ due: { ...before, order: "manual", tasks } });
    try {
      const due = await inTurn(() => api.arrangeDue(ids, get()));
      if (asked === dueAsked) set({ due });
    } catch (e) {
      if (asked === dueAsked) set({ due: before });
      set({ saveError: `Couldn't keep that order: ${e}` });
    }
  },
  refreshRuns: async () => {
    try {
      const { before, itemsBefore, board } = await inTurn(async () => ({ before: get().tasks, itemsBefore: get().actionItems, board: await api.loadBoard() }));
      const messageOf = (tasks: Task[], id: string) => tasks.find((t) => t.id === id)?.message;
      set((s) => ({
        runs: board.runs,
        settings: { ...s.settings, agent: board.settings.agent },
        tasks: s.tasks.map((task) => {
          const message = messageOf(board.tasks, task.id);
          // One written while this was read is newer, and about to be saved.
          return message === undefined || message === task.message || task.message !== messageOf(before, task.id) ? task : { ...task, message };
        }),
        actionItems: s.actionItems.map((item) => {
          const saved = board.actionItems.find((one) => one.id === item.id);
          const was = itemsBefore.find((one) => one.id === item.id);
          const same = (one: ActionItem | undefined) => one?.startedAt === item.startedAt && one.doneAt === item.doneAt;
          // As with a message: one marked while this was read is newer.
          return !saved || same(saved) || !same(was) ? item : { ...item, startedAt: saved.startedAt, doneAt: saved.doneAt };
        }),
      }));
    } catch {
      // The next change tries again.
    }
  },
  afterChanges: inTurn,
  saveRevision: (name) => inTurn(() => api.saveRevision(name, get())),
  restoreRevision: (id) => replace(() => api.restoreRevision(id, get())),
  importBoard: async (path, into) => {
    if (into === get().workspace) return replace(() => api.importBoard(path, get()));
    await inTurn(() => api.importElsewhere(into, path));
    set({ view: "board" });
    await get().openWorkspace(into);
  },
  importWorkspace: async (path, name) => {
    const workspace = await inTurn(() => api.importWorkspace(name, path));
    set((s) => ({ view: "board", workspaces: [...s.workspaces, workspace] }));
    await get().openWorkspace(workspace.id);
  },
  createActionItem: async () => {
    const item = await created(() => api.saveActionItem(null, { title: "New task", description: "", priority: 0 }));
    if (!item) return;
    // It's from no problem space, so with one in focus it wouldn't be listed.
    if (focusedSpace(get())) get().focusBoard();
    set((s) => ({ view: "actions", actionItems: [...s.actionItems, item], actionAt: { id: item.id, fresh: true } }));
  },
  addSuggestion: async (suggestion) => {
    const item = await created(() => api.addSuggestion(suggestion));
    if (item) set((s) => ({ actionItems: [...s.actionItems, item] }));
  },
  updateActionItem: (id, change) => update("actionItems", id, change, (item) => api.saveActionItem(id, item)),
  setActionItemProgress: (id, progress) => {
    const item = get().actionItems.find((one) => one.id === id);
    const startedAt = progress === "toDo" ? null : (item?.startedAt ?? (progress === "inProgress" ? Date.now() : null));
    return update("actionItems", id, { startedAt, doneAt: progress === "done" ? (item?.doneAt ?? Date.now()) : null }, () => api.setActionItemProgress(id, progress));
  },
  setActionItemLabels: (id, labels) => update("actionItems", id, { labels }, () => api.setActionItemLabels(id, labels)),
  deleteActionItem: async (id) => {
    if (await deleted(() => api.deleteActionItem(id))) set((s) => ({ actionItems: s.actionItems.filter((item) => item.id !== id) }));
  },
  loadLinear: (of, ask = false) => readLinear(of, ask, false),
  freshenLinear: async (of) => {
    const linear = get().linears[of];
    const known = !!linear && "labels" in linear.is;
    if (!known || Date.now() - linear.at > 24 * HOUR) await readLinear(of, false, known);
  },
  setLinearTeam: async (of, id) => linearIs(of, await api.setLinearTeam(of, id)),
  setLinearStatus: async (of, status) => {
    const linear = linearIn(get(), of);
    if (!linear || !("labels" in linear) || !linear.team) return;
    await api.setLinearStatus(of, linear.team, status);
    linearIs(of, { ...linear, status });
  },
  setLinearPriority: async (of, priority) => {
    const linear = linearIn(get(), of);
    if (!linear || !("labels" in linear)) return;
    await api.setLinearPriority(of, priority);
    linearIs(of, { ...linear, priority });
  },
  connectLinear: async (of, key) => linearIs(of, await api.linearConnect(of, key)),
  loginLinear: async (of) => {
    const login = ++linearLogins;
    set({ linearWaiting: of });
    try {
      linearIs(of, await api.linearLogin(of));
    } catch (e) {
      // A cancelled one says nothing.
      if (login === linearLogins) throw e;
    } finally {
      if (login === linearLogins) set({ linearWaiting: null });
    }
  },
  cancelLinearLogin: () => {
    linearLogins++;
    set({ linearWaiting: null });
    void api.linearLoginCancel();
  },
  dismissLinear: () => {
    set((s) => ({ linearDismissed: [...s.linearDismissed, s.workspace] }));
    localStorage.setItem(LINEAR_DISMISSED, JSON.stringify(get().linearDismissed));
  },
  disconnectLinear: async (of, ask = false) => {
    linearIs(of, (await api.linearDisconnect(of, ask)) ? { teams: null } : { locked: true });
  },
  // In turn, so that the ticket says what was written last.
  createTicket: (id, teamId) =>
    inTurn(async () => {
      const item = get().actionItems.find((a) => a.id === id);
      if (!item) return;
      const { ticket } = await api.createTicket(item, teamId);
      set((s) => ({ actionItems: s.actionItems.map((a) => (a.id === id ? { ...a, ticket } : a)) }));
    }),
  setLimit: (limit) => set({ limit: Math.max(1, Math.min(40, limit)) }),
  toggleSection: (id) => set((s) => ({ hiddenSections: { ...s.hiddenSections, [id]: !s.hiddenSections[id] } })),
  showAllSections: () => set({ hiddenSections: {} }),
  set: (patch) => set(patch),
  };
});
