import { getVersion } from "@tauri-apps/api/app";
import { Channel, convertFileSrc, invoke as invokeAny } from "@tauri-apps/api/core";
import { asColor, asIcon } from "../looks";
import * as mock from "../mock";
import type { ActionItem, Area, AvailableUpdate, DownloadProgress, Item, Label, Due, DueOrder, DueTask, PickedBoard, Replacement, Revision, Run, Schedule, ScheduledTask, Settings, Space, Status, Suggestion, Task, LinearConnection, LinearLocked, Note, Position, Priority, Progress, Workspace } from "../types";

export const isTauri = "__TAURI_INTERNALS__" in window;

/** The workspace that's open, which is the one that commands are about. */
let workspace = "1";
const invoke = <T,>(command: string, args?: Record<string, unknown>) => invokeAny<T>(command, { workspace: Number(workspace), ...args });

/** Rows as the backend has them: ids are numbers there, and text here. */
interface Rows {
  spaces: { id: number; name: string; question: string; color: string; x: number | null; y: number | null }[];
  groups: { id: number; spaceId: number; name: string; icon: string; color: string }[];
  tasks: { id: number; spaceId: number; groupId: number | null; title: string; notes: string; agentPrompt: string; message: string; schedule: Schedule | null; disabled: boolean; noSuggestions: boolean }[];
  runs: (Omit<Run, "id" | "taskId" | "suggestions"> & { id: number; taskId: number; suggestions: (Omit<Suggestion, "id"> & { id: number })[] })[];
  actionItems: (Omit<ActionItem, "id" | "suggestionId"> & { id: number; suggestionId: number | null })[];
  notes: { id: number; text: string; color: string; x: number; y: number; width: number }[];
  settings: Settings;
}

const toSpace = (row: Rows["spaces"][number]): Space => ({ ...row, id: String(row.id), color: asColor(row.color) });
const toNote = ({ id, text, color, x, y, width }: Rows["notes"][number]): Note => ({ id: String(id), text, color: asColor(color), x, y, width });
const toArea = (row: Rows["groups"][number]): Area => ({ id: String(row.id), spaceId: String(row.spaceId), name: row.name, icon: asIcon(row.icon), color: asColor(row.color) });
const toTask = (row: Rows["tasks"][number]): Task => ({
  id: String(row.id),
  spaceId: String(row.spaceId),
  areaId: row.groupId === null ? null : String(row.groupId),
  title: row.title,
  notes: row.notes,
  agentPrompt: row.agentPrompt,
  message: row.message,
  schedule: row.schedule,
  disabled: row.disabled,
  noSuggestions: row.noSuggestions,
  status: "new",
  done: 0,
  total: 0,
  unit: "",
  emits: [],
});

const toRun = (row: Rows["runs"][number]): Run => ({
  ...row,
  id: String(row.id),
  taskId: String(row.taskId),
  suggestions: row.suggestions.map((s) => ({ ...s, id: String(s.id) })),
});
const toActionItem = (row: Rows["actionItems"][number]): ActionItem => ({ ...row, id: String(row.id), suggestionId: row.suggestionId === null ? null : String(row.suggestionId) });

type Numbered<T> = Omit<T, "taskId"> & { taskId: number };
const toDue = (row: Omit<Due, "tasks" | "scheduled"> & { tasks: Numbered<DueTask>[]; scheduled: Numbered<ScheduledTask>[] }): Due => ({
  ...row,
  scheduled: row.scheduled.map((t) => ({ ...t, taskId: String(t.taskId) })),
  tasks: row.tasks.map((t) => ({ ...t, taskId: String(t.taskId) })),
});

const num = (id: string | null) => (id === null ? null : Number(id));
let created = 0;
/** Of each workspace that's connected. */
const mockLinear: Record<string, LinearConnection | undefined> = {};
const mockConnection = (via: LinearConnection["via"], team: string | null = null): LinearConnection => ({
  workspace: "Sample shop",
  teams: mock.teams,
  team,
  labels: team ? mock.labels.filter((l) => !l.teamId || l.teamId === team) : [],
  statuses: mock.statuses.filter((s) => s.teamId === team),
  status: null,
  priority: null,
  via,
});
/** Counts logins in the sample, which take a moment as if someone were letting Roshi in. */
let mockLogins = 0;
const mockSettings = (of: string): Settings => (of === workspace ? mock.settings : mock.closedBoard(of).settings);
const mockId = (id: string | null) => id ?? `new${++created}`;

export interface Board {
  spaces: Space[];
  areas: Area[];
  tasks: Task[];
  /** The latest first. */
  runs: Run[];
  actionItems: ActionItem[];
  notes: Note[];
  settings: Settings;
}

/** A board with the sample's problems and findings, which the app has none of. */
export type Sample = Board & { items: Item[] };

/**
 * Backend commands. In a plain browser (UI development) they work on sample data, which lasts until
 * the page reloads. Saving with an `id` of `null` creates.
 */
export const api = {
  workspaces: async (): Promise<Workspace[]> =>
    isTauri ? (await invoke<(Omit<Workspace, "id"> & { id: number })[]>("workspaces")).map((w) => ({ ...w, id: String(w.id) })) : mock.listWorkspaces(),

  saveWorkspace: async (id: string | null, name: string): Promise<Workspace> => {
    if (!isTauri) return mock.saveWorkspace(id, name);
    const saved = await invoke<Omit<Workspace, "id"> & { id: number }>("save_workspace", { id: num(id), name });
    return { ...saved, id: String(saved.id) };
  },

  /** With everything in it. */
  deleteWorkspace: async (id: string): Promise<void> => (isTauri ? invoke("delete_workspace", { id: num(id) }) : mock.deleteWorkspace(id)),

  /** Reads another workspace's board. From then on, all of this is about that one. */
  openWorkspace: async (id: string, sample: Sample): Promise<Sample> => {
    if (!isTauri) {
      const board = mock.openWorkspace(workspace, id, sample);
      workspace = id;
      return board;
    }
    const board = await api.loadBoard(id);
    workspace = id;
    return { ...board, items: [] };
  },

  loadBoard: async (of = workspace): Promise<Board> => {
    if (!isTauri) return { spaces: mock.spaces, areas: mock.areas, tasks: mock.tasks, runs: mock.runs, actionItems: mock.actionItems, notes: [], settings: mock.settings };
    const rows = await invoke<Rows>("load_board", { workspace: Number(of) });
    return { spaces: rows.spaces.map(toSpace), areas: rows.groups.map(toArea), tasks: rows.tasks.map(toTask), runs: rows.runs.map(toRun), actionItems: rows.actionItems.map(toActionItem), notes: rows.notes.map(toNote), settings: rows.settings };
  },

  /** Where it is stays as it is: see `arrange`. */
  saveSpace: async (id: string | null, { name, question, color }: Pick<Space, "name" | "question" | "color">): Promise<Space> =>
    isTauri ? toSpace(await invoke("save_space", { id: num(id), name, question, color })) : { id: mockId(id), name, question, color, x: null, y: null },

  /** Without `before` it goes after the other topics. */
  moveSpace: async (id: string, before: string | null): Promise<void> => (isTauri ? invoke("move_space", { id: num(id), before: num(before) }) : undefined),

  /** Puts problem spaces and notes somewhere on the board. */
  arrange: async (spaces: Position[], notes: Position[]): Promise<void> => {
    const rows = (all: Position[]) => all.map((p) => ({ ...p, id: num(p.id) }));
    if (isTauri) await invoke("arrange", { spaces: rows(spaces), notes: rows(notes) });
  },

  /** One that's there already stays where it is: see `arrange`. */
  saveNote: async (id: string | null, { text, color, x, y, width }: Omit<Note, "id">): Promise<Note> =>
    isTauri ? toNote(await invoke("save_note", { id: num(id), text, color, x, y, width })) : { id: mockId(id), text, color, x, y, width },

  deleteNote: async (id: string): Promise<void> => (isTauri ? invoke("delete_note", { id: num(id) }) : undefined),

  /** Deletes its groups and tasks too. */
  deleteSpace: async (id: string): Promise<void> => (isTauri ? invoke("delete_space", { id: num(id) }) : undefined),

  saveArea: async (id: string | null, { spaceId, name, icon, color }: Omit<Area, "id">): Promise<Area> =>
    isTauri ? toArea(await invoke("save_group", { id: num(id), spaceId: num(spaceId), name, icon, color })) : { id: mockId(id), spaceId, name, icon, color },

  /** Its tasks come along. Without `before` it goes after the other groups. */
  moveArea: async (id: string, { spaceId, before }: { spaceId: string; before: string | null }): Promise<void> =>
    isTauri ? invoke("move_group", { id: num(id), spaceId: num(spaceId), before: num(before) }) : undefined,

  /** Its tasks stay in the problem space, in no group. */
  deleteArea: async (id: string): Promise<void> => (isTauri ? invoke("delete_group", { id: num(id) }) : undefined),

  saveTask: async (id: string | null, { spaceId, areaId, title, notes = "", agentPrompt = "", schedule, disabled, noSuggestions }: Pick<Task, "spaceId" | "areaId" | "title" | "notes" | "agentPrompt" | "schedule" | "disabled" | "noSuggestions">): Promise<Task> =>
    isTauri
      ? toTask(await invoke("save_task", { id: num(id), spaceId: num(spaceId), groupId: num(areaId), title, notes, agentPrompt }))
      : { id: mockId(id), spaceId, areaId, title, notes, agentPrompt, message: "", schedule, disabled, noSuggestions, status: "new", done: 0, total: 0, unit: "", emits: [] },

  /** What to tell its next run. Saving a task leaves it, as a run may have taken it meanwhile. */
  setTaskMessage: async (id: string, message: string): Promise<void> => {
    if (isTauri) await invoke("set_task_message", { id: num(id), message });
  },

  /** With `null` it goes to the end of the queue. */
  setTaskSchedule: async (id: string, schedule: Schedule | null): Promise<void> => {
    if (isTauri) await invoke("set_task_schedule", { id: num(id), schedule });
    else mock.scheduled(id);
  },

  /** Keeps it from agents, or gives it back to them. */
  setTaskDisabled: async (id: string, disabled: boolean): Promise<void> => {
    if (isTauri) await invoke("set_task_disabled", { id: num(id), disabled });
    else if (!disabled) mock.scheduled(id);
  },

  /** Has its runs suggest no tasks, or lets them again. */
  setTaskNoSuggestions: async (id: string, noSuggestions: boolean): Promise<void> => {
    if (isTauri) await invoke("set_task_no_suggestions", { id: num(id), noSuggestions });
  },

  deleteTask: async (id: string): Promise<void> => (isTauri ? invoke("delete_task", { id: num(id) }) : undefined),

  saveActionItem: async (id: string | null, { title, description, priority }: Omit<Suggestion, "id">): Promise<ActionItem> =>
    isTauri
      ? toActionItem(await invoke("save_action_item", { id: num(id), title, description, priority }))
      : { id: mockId(id), suggestionId: null, title, description, priority, createdAt: Date.now(), startedAt: null, doneAt: null, ticket: null, labels: [] },

  /** Makes an action item of a suggestion, which can be done once. */
  addSuggestion: async (suggestion: Suggestion): Promise<ActionItem> =>
    isTauri
      ? toActionItem(await invoke("add_suggestion", { id: num(suggestion.id) }))
      : { ...suggestion, id: mockId(null), suggestionId: suggestion.id, createdAt: Date.now(), startedAt: null, doneAt: null, ticket: null, labels: [] },

  setActionItemLabels: async (id: string, labels: Label[]): Promise<void> => {
    if (isTauri) await invoke("set_action_item_labels", { id: num(id), labels });
  },

  setActionItemProgress: async (id: string, progress: Progress): Promise<void> => {
    if (isTauri) await invoke("set_action_item_progress", { id: num(id), progress });
  },

  /** What it was made from stays a suggestion. */
  deleteActionItem: async (id: string): Promise<void> => (isTauri ? invoke("delete_action_item", { id: num(id) }) : undefined),

  /** The teams in Linear and the labels of the one that's picked, or `null` while it isn't connected. macOS only asks for the keychain's password with `ask`. */
  linearTeams: async (of: string, ask: boolean): Promise<LinearConnection | LinearLocked | null> => (isTauri ? invoke("linear_teams", { workspace: Number(of), ask }) : (mockLinear[of] ?? null)),

  /** Where tickets go from now on. */
  setLinearTeam: async (of: string, id: string): Promise<LinearConnection> => (isTauri ? invoke("set_linear_team", { workspace: Number(of), id }) : (mockLinear[of] = { ...mockConnection(mockLinear[of]!.via, id), priority: mockLinear[of]!.priority })),

  /** What the team's new tickets start in. */
  setLinearStatus: async (of: string, teamId: string, status: Status | null): Promise<void> => {
    if (isTauri) await invoke("set_linear_status", { workspace: Number(of), teamId, status });
    else mockLinear[of] = { ...mockLinear[of]!, status };
  },

  /** The priority of all new tickets. */
  setLinearPriority: async (of: string, priority: Priority | null): Promise<void> => {
    if (isTauri) await invoke("set_linear_priority", { workspace: Number(of), of: priority });
    else mockLinear[of] = { ...mockLinear[of]!, priority };
  },

  /** With an API key, in place of a login. */
  linearConnect: async (of: string, key: string): Promise<LinearConnection> => (isTauri ? invoke("linear_connect", { workspace: Number(of), key }) : (mockLinear[of] = mockConnection("key"))),

  /** Through the browser, in place of an API key. It waits until Linear sends the browser back. */
  linearLogin: async (of: string): Promise<LinearConnection> => {
    if (isTauri) return invoke("linear_login", { workspace: Number(of) });
    const login = ++mockLogins;
    await new Promise((done) => setTimeout(done, 2500));
    if (login !== mockLogins) throw "Connecting Linear was cancelled";
    return (mockLinear[of] = mockConnection("login"));
  },

  linearLoginCancel: async (): Promise<void> => {
    if (isTauri) return invoke("linear_login_cancel");
    mockLogins++;
  },

  /** `false` if macOS has to ask first, which it only does with `ask`. */
  linearDisconnect: async (of: string, ask: boolean): Promise<boolean> => {
    if (isTauri) return invoke("linear_disconnect", { workspace: Number(of), ask });
    delete mockLinear[of];
    return true;
  },

  createTicket: async (item: ActionItem, teamId: string): Promise<ActionItem> =>
    isTauri ? toActionItem(await invoke("create_ticket", { id: num(item.id), teamId })) : { ...item, ticket: { name: `SHOP-${100 + ++created}`, url: "https://linear.app" } },

  openTicket: async (id: string): Promise<void> => (isTauri ? invoke("open_ticket", { id: num(id) }) : undefined),

  /** In the browser, or in the app that takes it. */
  openLink: async (url: string): Promise<void> => {
    if (isTauri) await invoke("open_link", { url });
    else window.open(url, "_blank", "noopener");
  },

  /** Marks what came out of a run as looked at, or not. */
  setRunReviewed: async (id: string, reviewed: boolean): Promise<void> => {
    if (isTauri) await invoke("set_run_reviewed", { id: num(id), reviewed });
  },

  /** Marks what came out of a run as useful, or not. */
  setRunUseful: async (id: string, useful: boolean): Promise<void> => (isTauri ? invoke("set_run_useful", { id: num(id), useful }) : undefined),

  /** A workspace's settings, whether it's the one that's open or not. */
  settings: async (of: string): Promise<Settings> => (isTauri ? (await api.loadBoard(of)).settings : { ...mockSettings(of) }),

  /** Gives back what's due in that workspace, as the one below does. */
  setRunLimit: async (of: string, limit: number, sample: Pick<Board, "tasks" | "runs" | "actionItems">): Promise<Due> => {
    if (isTauri) return toDue(await invoke("set_run_limit", { workspace: Number(of), limit }));
    mockSettings(of).runLimit = limit;
    return mock.due(sample);
  },

  setRunExpiry: async (of: string, minutes: number, sample: Pick<Board, "tasks" | "runs" | "actionItems">): Promise<Due> => {
    if (isTauri) return toDue(await invoke("set_run_expiry", { workspace: Number(of), minutes }));
    mockSettings(of).runExpiryMinutes = minutes;
    return mock.due(sample);
  },

  /** Only here: its schedule goes on in Claude. */
  forgetAgent: async (of: string): Promise<void> => {
    if (isTauri) await invoke("forget_agent", { workspace: Number(of) });
    else mockSettings(of).agent = null;
  },

  /** The sample's order needs what's on the board, which the app reads itself. */
  dueTasks: async (sample: Pick<Board, "tasks" | "runs" | "actionItems">): Promise<Due> => (isTauri ? toDue(await invoke("due_tasks")) : mock.due(sample)),

  setDueOrder: async (order: DueOrder, sample: Pick<Board, "tasks" | "runs" | "actionItems">): Promise<Due> =>
    isTauri ? toDue(await invoke("set_due_order", { order })) : mock.due(sample, order),

  /** Puts the due tasks in your own order, which is the one they're in from then on. */
  arrangeDue: async (ids: string[], sample: Pick<Board, "tasks" | "runs" | "actionItems">): Promise<Due> => {
    if (isTauri) return toDue(await invoke("arrange_due", { ids: ids.map(Number) }));
    mock.arrangeDue(ids);
    return mock.due(sample, "manual");
  },

  /** The latest first. */
  revisions: async (): Promise<Revision[]> =>
    isTauri ? (await invoke<(Omit<Revision, "id"> & { id: number })[]>("revisions")).map((r) => ({ ...r, id: String(r.id) })) : mock.revisions(),

  /** The sample's revisions need what's on the board, which the app reads itself. That goes for these below too. */
  saveRevision: async (name: string, sample: Board): Promise<void> => {
    if (isTauri) await invoke("save_revision", { name });
    else mock.saveRevision(name, sample);
  },

  deleteRevision: async (id: string): Promise<void> => (isTauri ? invoke("delete_revision", { id: num(id) }) : mock.deleteRevision(id)),

  previewRestore: async (id: string, sample: Board): Promise<Replacement> => (isTauri ? invoke("preview_restore", { id: num(id) }) : mock.previewRestore(id, sample)),

  /** Gives back the board there is from then on, as importing does. */
  restoreRevision: async (id: string, sample: Board): Promise<Board> => {
    if (!isTauri) return mock.restoreRevision(id, sample);
    await invoke("restore_revision", { id: num(id) });
    return api.loadBoard();
  },

  /** Asks where to, and says what the file is called, or `null` if that was cancelled. */
  exportBoard: async (name: string, sample: Board): Promise<string | null> => (isTauri ? invoke("export_board", { name }) : mock.exportBoard(name, sample)),

  /** Asks for a file and says what's in it, or `null` if that was cancelled. */
  pickBoard: async (): Promise<PickedBoard | null> => (isTauri ? invoke("pick_board") : mock.pickBoard()),

  /** What importing a file into a workspace would do, whether it's the one that's open or not. */
  previewImport: async (into: string, path: string, sample: Board): Promise<Replacement> =>
    isTauri ? invoke("preview_import", { workspace: Number(into), path }) : mock.previewImport(into === workspace ? sample : mock.closedBoard(into)),

  /** Gives back the board there is from then on in the workspace that's open. */
  importBoard: async (path: string, sample: Board): Promise<Board> => {
    if (!isTauri) return mock.importBoard(sample);
    await invoke("import_board", { path });
    return api.loadBoard();
  },

  /** Puts a file in place of the board of a workspace that isn't open. */
  importElsewhere: async (into: string, path: string): Promise<void> => (isTauri ? invoke("import_board", { workspace: Number(into), path }) : mock.importElsewhere(into)),

  importWorkspace: async (name: string, path: string): Promise<Workspace> => {
    if (!isTauri) return mock.importWorkspace(name);
    const made = await invoke<Omit<Workspace, "id"> & { id: number }>("import_workspace", { name, path });
    return { ...made, id: String(made.id) };
  },

  appVersion: async (): Promise<string> => (isTauri ? getVersion() : "0.0.0"),

  /** The latest release, if it's newer than the running app. */
  checkUpdate: async (): Promise<AvailableUpdate | null> => (isTauri ? invoke("check_update") : mock.checkUpdate()),

  /** Downloads what `checkUpdate` found. */
  downloadUpdate: async (onProgress: (progress: DownloadProgress) => void): Promise<void> => {
    if (!isTauri) return mock.downloadUpdate(onProgress);
    const channel = new Channel<DownloadProgress>();
    channel.onmessage = onProgress;
    await invoke("download_update", { onProgress: channel });
  },

  /** Installs what was downloaded and restarts the app, so this only ends if it fails. */
  installUpdate: async (): Promise<void> => (isTauri ? invoke("install_update") : mock.installUpdate()),

  /** Where a frame gets one of a run's artifacts. In the app that's artifact.rs, where a run's files are next to each other. */
  artifactUrl: (runId: string, name: string): string =>
    isTauri ? `${convertFileSrc("", "artifact")}${workspace}/${runId}/${encodeURIComponent(name)}` : `data:text/html;charset=utf-8,${encodeURIComponent(mock.artifacts[name] ?? "")}`,
};
