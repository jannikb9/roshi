import type { Color, IconName } from "./looks";

/** What an agent reports. Roshi shows both, and neither says what to do about it. */
export type Kind = "problem" | "finding";

/** Who runs a task: a Claude Code session (the subscription), or Haiku over the API for simple ones. */
export type Runner = "claude" | "haiku";

export type Severity = "high" | "medium" | "low";

/** A board of its own, with its tasks, runs, action items, limits and agent. Nothing in one refers to another. */
export interface Workspace {
  id: string;
  name: string;
  /** How many of its runs wait for you to review them. */
  toReview: number;
}

/** A file picked to import, and what's in it. */
export interface PickedBoard {
  path: string;
  name: string;
  savedAt: number;
  counts: Counts;
}

export interface Space {
  id: string;
  name: string;
  /** What the tasks in it are trying to understand. */
  question: string;
  color: Color;
  /** Where on the board you put it, or `null` while the board lays it out itself. */
  x: number | null;
  y: number | null;
}

/** Text put anywhere on the board, which belongs to nothing. */
export interface Note {
  id: string;
  text: string;
  color: Color;
  x: number;
  y: number;
  width: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Where a problem space or a note goes on the board. */
export type Position = Point & { id: string };

/** A group of tasks in a problem space: a lane on the board. */
export interface Area {
  id: string;
  spaceId: string;
  name: string;
  icon: IconName;
  color: Color;
}

/** Something a running task reports once it has done `at` units: a new item, or one more sighting of a known one. */
export interface Emit {
  at: number;
  item?: Omit<Item, "id" | "areaId" | "taskId" | "state" | "unread" | "at" | "thread">;
  /** The item this is another sighting of: Haiku merges it instead of adding a card. */
  bump?: string;
}

/**
 * What the app calls a routine: agents do it again and again. What the app calls a task is an
 * `ActionItem`. Here, in the database and in exported boards they keep the names they had first.
 */
export interface Task {
  id: string;
  spaceId: string;
  /** The group it's in, if any. */
  areaId: string | null;
  title: string;
  /** Details for whoever does it. */
  notes?: string;
  /** How an agent does it. The board only says whether there is one: it's read and written in its own dialog. */
  agentPrompt?: string;
  /** What you want to tell its next run, in Markdown, and only that one: it moves there when the run starts. Often empty. */
  message: string;
  /** When it's due, or `null` while it's in the queue instead. */
  schedule: Schedule | null;
  /** Whether agents don't get it for now, with all it has kept for later. */
  disabled: boolean;
  /** Whether you don't want its runs to suggest tasks. */
  noSuggestions: boolean;
  /** Who runs it. Only sample tasks have one: how tasks run isn't decided yet. */
  runner?: Runner;
  /** `new` is all a task you create can be so far; the others are the sample's. */
  status: "new" | "queued" | "running" | "done";
  done: number;
  total: number;
  /** What `done` and `total` count: "sessions", "charts", "flows". */
  unit: string;
  emits: Emit[];
}

/** Times of its own that a task is due at, on this Mac's clock. */
export interface Schedule {
  /** 1 to 7, from Monday to Sunday, in order. */
  days: number[];
  /** As in "09:00", in order. */
  times: string[];
}

/** One time an agent did a task. */
export interface Run {
  id: string;
  taskId: string;
  /** The model that did it, by its id. */
  model: string;
  /** What you told this run alone, in Markdown, or empty. */
  message: string;
  /** What came out, in Markdown. Empty while it's in progress. */
  result: string;
  startedAt: number;
  /** `null` while it's in progress. */
  completedAt: number | null;
  /** When you looked at what came out. Until then the run is open, and its task isn't due. */
  reviewedAt: number | null;
  /** Whether you marked what came out as useful, which says how well its task does. */
  useful: boolean;
  /** What it left for the task's next runs, in Markdown, or `null` if it left the memory as it was. */
  memory: string | null;
  /** The names of the files that came out with it: HTML so far, for results that are a small website. */
  artifacts: string[];
  suggestions: Suggestion[];
}

/** As Linear counts: 0 is none, then from urgent to low. */
export type Priority = 0 | 1 | 2 | 3 | 4;

/** An action item as the agent suggested it. It stays with its run as it is, whatever becomes of it. */
export interface Suggestion {
  id: string;
  title: string;
  description: string;
  priority: Priority;
}

/** How far an action item is. */
export type Progress = "toDo" | "inProgress" | "done";

/** Something to do, much like a ticket in Linear, which it can be turned into. */
export interface ActionItem extends Suggestion {
  /** What it was made from, unless it was written by hand. */
  suggestionId: string | null;
  createdAt: number;
  /** Since when it's in progress. It stays once it's done. */
  startedAt: number | null;
  doneAt: number | null;
  /** What it became in Linear: "ENG-123". */
  ticket: { name: string; url: string } | null;
  /** What its ticket gets in Linear. */
  labels: Label[];
}

/** A label in Linear, as it was when it was picked. Its id says which one it is, also once it's renamed. */
export interface Label {
  id: string;
  name: string;
  /** In hex: "#EB5757". */
  color: string;
}

/** A label that tickets of a team can have. Of a `single` group's, a ticket can have only one. */
export interface TeamLabel extends Label {
  group: { id: string; name: string; single: boolean } | null;
}

/** A team in Linear, which is where a ticket goes. */
export interface Team {
  id: string;
  name: string;
}

/** A status that a team's tickets can have, such as Backlog. */
export interface Status {
  id: string;
  name: string;
}

/** What's in Linear for Roshi, and whether it gets in with a login in the browser or an API key. Only ever one. */
export interface LinearConnection {
  workspace: string;
  teams: Team[];
  /** The id of the team that tickets go to, or `null` until one is picked. */
  team: string | null;
  /** What that team's tickets can have: its own labels and the workspace's. Those in a group come last, group by group. */
  labels: TeamLabel[];
  /** What its tickets can start in, in Linear's order. */
  statuses: Status[];
  /** What they do start in, or `null` to leave it to Linear. It may be gone from the team since it was picked. */
  status: Status | null;
  /** What tickets get, or `null` for their action item's. */
  priority: Priority | null;
  via: "login" | "key";
}

/** It's connected, but macOS has to ask before Roshi may use the keychain. */
export interface LinearLocked {
  locked: true;
}

export interface Evidence {
  kind: "session" | "chart" | "step" | "quote";
  label: string;
  detail?: string;
  /** A chart's bars, and the one the item is about. */
  bars?: number[];
  highlight?: number;
}

export interface Message {
  from: "you" | "agent";
  text: string;
  at: number;
}

export interface Item {
  id: string;
  kind: Kind;
  areaId: string;
  taskId: string;
  title: string;
  /** What was observed, in the agent's words. */
  body: string;
  severity?: Severity;
  /** A finding's headline number. */
  stat?: { value: string; label: string };
  /** How often it was seen, and out of what: 9 "of 31 sessions". */
  seen: number;
  of?: string;
  evidence: Evidence[];
  state: "open" | "resolved" | "dismissed";
  unread: boolean;
  at: number;
  thread: Message[];
}

export interface LogEntry {
  id: number;
  at: number;
  who: Runner | "roshi";
  session?: string;
  command: string;
  note?: string;
}

/** What is being written on the board, in place. `fresh` is one just created, whose name is there to be typed over. */
export type Editing = { id: string; fresh?: boolean } & (
  | { type: "space"; field: "name" | "question" }
  | { type: "area" }
  | { type: "note" }
  | { type: "task"; field: "title" | "notes" | "message" }
);

export type Focus = { type: "board" } | { type: "space"; id: string } | { type: "item"; id: string };

/** What fills the window: where work is defined, where it's run and reviewed, and what came of it. */
export type View = "board" | "due" | "actions";

/** How the due tasks are ordered. The next agent that asks gets the one on top. */
export type DueOrder = "smart" | "manual" | "most-action-items" | "least-run" | "most-run";

/** A task that's due, with what its place in the order is made of and how well it did so far. */
export interface DueTask {
  taskId: string;
  runs: number;
  lastRunAt: number | null;
  /** The action items that came of its runs' suggestions. */
  actionItems: number;
  /** The runs that were handed in, and how many of them you marked as useful. */
  reports: number;
  useful: number;
  /** On top in Smart order to try what hasn't run in a while, not for what it brought. */
  explores: boolean;
}

/** What you set about agents and their runs. */
export interface Settings {
  /** How many runs may be open at once: in progress, or done and not yet reviewed. */
  runLimit: number;
  /** After how long a run in progress expires, and its task is due again. */
  runExpiryMinutes: number;
  /** The agent that's scheduled to do tasks by itself, or `null` for none. Nothing until it's read. */
  agent?: ScheduledAgent | null;
}

/** An agent's schedule, as it said it set it up. The schedule itself is Claude's, and Roshi can't read it. */
export interface ScheduledAgent {
  /** How often it does a task, in words: "every hour". */
  pace: string;
  connectedAt: number;
}

/** A task with times of its own, and no run in progress. */
export interface ScheduledTask extends DueTask {
  /** Whether its time has come, and no run started since. */
  due: boolean;
  /** The time that has come, or else the next one. */
  at: number;
}

export interface Due {
  /** Those with a schedule. The due ones come first, and all of them by their time. */
  scheduled: ScheduledTask[];
  order: DueOrder;
  /** How many of `tasks` are due: as many as more runs may be open. The others wait. */
  slots: number;
  /** The runs in progress and those to review, without those of tasks with a schedule. */
  open: number;
  /** Those with no schedule and no open run, the next first. */
  tasks: DueTask[];
}

/** How much is on a board. */
export interface Counts {
  spaces: number;
  groups: number;
  tasks: number;
  runs: number;
  artifacts: number;
  actionItems: number;
  notes: number;
}

/** A copy of the whole board, to go back to. */
export interface Revision {
  id: string;
  name: string;
  createdAt: number;
  /** Whether Roshi saved it by itself, before it replaced the board. */
  automatic: boolean;
  counts: Counts;
}

/** What replacing the board with a revision or a file does to it. */
export interface Replacement {
  name: string;
  savedAt: number;
  now: Counts;
  after: Counts;
  /** The tasks whose runs in progress stay, and those whose runs go because the new board hasn't got them. */
  kept: string[];
  lost: string[];
}

/** A newer release than the running app. */
export interface AvailableUpdate {
  version: string;
  currentVersion: string;
  /** CHANGELOG.md as of `version`: `## <version> — <date>` sections, the newest first. */
  changelog: string;
}

export interface DownloadProgress {
  downloaded: number;
  /** In bytes, or `null` if the server doesn't say. */
  total: number | null;
}

/** The parts of the Settings dialog. */
export type SettingsSection = "general" | "integrations";
