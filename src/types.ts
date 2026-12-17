/** What an agent reports. Roshi shows both, and neither says what to do about it. */
export type Kind = "problem" | "finding";

/** Where a group of tasks looks, in the sample data. */
export type Source = "recordings" | "analytics" | "product";

/** Who runs a task: a Claude Code session (the subscription), or Haiku over the API for simple ones. */
export type Runner = "claude" | "haiku";

export type Severity = "high" | "medium" | "low";

export interface Space {
  id: string;
  name: string;
  /** What the tasks in it are trying to understand. */
  question: string;
}

/** A group of tasks in a problem space: a lane on the board. */
export interface Area {
  id: string;
  spaceId: string;
  name: string;
  source?: Source;
}

/** Something a running task reports once it has done `at` units: a new item, or one more sighting of a known one. */
export interface Emit {
  at: number;
  item?: Omit<Item, "id" | "areaId" | "taskId" | "state" | "unread" | "at" | "thread">;
  /** The item this is another sighting of: Haiku merges it instead of adding a card. */
  bump?: string;
}

export interface Task {
  id: string;
  spaceId: string;
  /** The group it's in, if any. */
  areaId: string | null;
  title: string;
  /** Details for whoever does it. */
  notes?: string;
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

/** The open create or edit dialog: `id` names what is edited, without one it creates. */
export type Editing =
  | { type: "space"; id?: string }
  | { type: "area"; id?: string; spaceId?: string }
  | { type: "task"; id?: string; spaceId?: string; areaId?: string };

export type Focus = { type: "board" } | { type: "space"; id: string } | { type: "item"; id: string };
