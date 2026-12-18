import { invoke } from "@tauri-apps/api/core";
import * as mock from "../mock";
import type { Area, Space, Task } from "../types";

export const isTauri = "__TAURI_INTERNALS__" in window;

/** Rows as the backend has them: ids are numbers there, and text here. */
interface Rows {
  spaces: { id: number; name: string; question: string }[];
  groups: { id: number; spaceId: number; name: string }[];
  tasks: { id: number; spaceId: number; groupId: number | null; title: string; notes: string }[];
}

const toSpace = (row: Rows["spaces"][number]): Space => ({ ...row, id: String(row.id) });
const toArea = (row: Rows["groups"][number]): Area => ({ id: String(row.id), spaceId: String(row.spaceId), name: row.name });
const toTask = (row: Rows["tasks"][number]): Task => ({
  id: String(row.id),
  spaceId: String(row.spaceId),
  areaId: row.groupId === null ? null : String(row.groupId),
  title: row.title,
  notes: row.notes,
  status: "new",
  done: 0,
  total: 0,
  unit: "",
  emits: [],
});

const num = (id: string | null) => (id === null ? null : Number(id));
let created = 0;
const mockId = (id: string | null) => id ?? `new${++created}`;

export interface Board {
  spaces: Space[];
  areas: Area[];
  tasks: Task[];
}

/**
 * Backend commands. In a plain browser (UI development) they work on sample data, which lasts until
 * the page reloads. Saving with an `id` of `null` creates.
 */
export const api = {
  loadBoard: async (): Promise<Board> => {
    if (!isTauri) return { spaces: mock.spaces, areas: mock.areas, tasks: mock.tasks };
    const rows = await invoke<Rows>("load_board");
    return { spaces: rows.spaces.map(toSpace), areas: rows.groups.map(toArea), tasks: rows.tasks.map(toTask) };
  },

  saveSpace: async (id: string | null, name: string, question: string): Promise<Space> =>
    isTauri ? toSpace(await invoke("save_space", { id: num(id), name, question })) : { id: mockId(id), name, question },

  /** Deletes its groups and tasks too. */
  deleteSpace: async (id: string): Promise<void> => (isTauri ? invoke("delete_space", { id: num(id) }) : undefined),

  /** Afterwards the group holds exactly these tasks. */
  saveArea: async (id: string | null, spaceId: string, name: string, taskIds: string[]): Promise<Area> =>
    isTauri ? toArea(await invoke("save_group", { id: num(id), spaceId: num(spaceId), name, taskIds: taskIds.map(Number) })) : { id: mockId(id), spaceId, name },

  /** Its tasks stay in the problem space, in no group. */
  deleteArea: async (id: string): Promise<void> => (isTauri ? invoke("delete_group", { id: num(id) }) : undefined),

  saveTask: async (id: string | null, spaceId: string, areaId: string | null, title: string, notes: string): Promise<Task> =>
    isTauri
      ? toTask(await invoke("save_task", { id: num(id), spaceId: num(spaceId), groupId: num(areaId), title, notes }))
      : { id: mockId(id), spaceId, areaId, title, notes, status: "new", done: 0, total: 0, unit: "", emits: [] },

  deleteTask: async (id: string): Promise<void> => (isTauri ? invoke("delete_task", { id: num(id) }) : undefined),
};
