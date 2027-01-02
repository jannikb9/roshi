import { CalendarClock, CircleDashed, Ellipsis, History, ListTodo, MessageSquare, Power, PowerOff } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { scheduleText } from "../lib/schedule";
import { cn, runState } from "../lib/utils";
import { useStore, type Place } from "../store";
import type { Task } from "../types";
import { Editable } from "./Editable";
import { BoardMenu, DeleteItem, MenuLine } from "./LookMenu";
import { Markdown } from "./Markdown";
import { QueueIcon } from "./QueueIcon";
import { RunIcon, stateLabel } from "./RunHistory";
import { GroupIcon, Switch, Tooltip } from "./ui";
import { Ghost, useDrag } from "./useDrag";

/** What an empty description says. Agents go by it, so it's for how they do the task too. */
export const describeRoutine = "Describe this routine and tell your agent what to do";

/** A column that tasks can be dropped in. */
export function Column({ id, spaceId, areaId, faded, children }: Place & { id?: string; faded?: boolean; children: ReactNode }) {
  const over = useStore((s) => s.dropAt?.spaceId === spaceId && s.dropAt.areaId === areaId);
  return (
    <div id={id} data-column data-space={spaceId} data-area={areaId ?? undefined} className={cn("relative flex w-[280px] shrink-0 flex-col gap-2.5", faded && "opacity-40")}>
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

const card = "flex items-start gap-2 rounded-lg border bg-bg px-3 py-2.5 text-left";
const title = "text-[13px] leading-[18px] font-medium text-fg";
const notes = "mt-1 text-[12px] leading-[17px] text-fg-subtle";
const marker = "flex items-center gap-1 text-[11px] leading-4 hover:text-fg";

/** A task that was created and that nothing has worked on. Clicking it writes in it, dragging it moves it to another group. */
export function TaskCard({ task }: { task: Task }) {
  const edit = useStore((s) => s.edit);
  const editing = useStore((s) => (s.editing?.type === "task" && s.editing.id === task.id ? s.editing : null));
  const set = useStore((s) => s.set);
  const showDue = useStore((s) => s.showDue);
  const showActions = useStore((s) => s.showActions);
  const update = useStore((s) => s.updateTask);
  const { ghost, handlers, endsDrag, clicked } = useDrag<Place>({
    at: (x, y) => placeAt(x, y, task),
    show: (dropAt, dragging) => set({ dragging, dropAt }),
    drop: (to) => void update(task.id, to),
  });
  if (editing) return <TaskEditor task={task} field={editing.field} fresh={editing.fresh} />;

  const open = (e: MouseEvent<HTMLElement>) => {
    if (endsDrag(e)) return;
    const on = clicked(e);
    if (on.closest("[data-schedule]")) return set({ scheduleOf: task.id });
    const run = on.closest<HTMLElement>("[data-run]")?.dataset.run;
    if (run) return showDue({ runId: run });
    if (on.closest("[data-due]")) return showDue({ taskId: task.id });
    const todo = on.closest<HTMLElement>("[data-todo]")?.dataset.todo;
    if (todo) return showActions(todo);
    edit({ type: "task", id: task.id, field: on.closest("[data-notes]") ? "notes" : on.closest("[data-message]") ? "message" : "title" });
  };
  return (
    <div className="group/task relative">
      <button type="button" data-card {...handlers} onClick={open} className={cn(card, "w-full border-border transition-colors hover:border-border-strong", ghost && "opacity-40")}>
        <TaskText task={task} />
      </button>
      <TaskMenu task={task} />
      {ghost && (
        <Ghost style={ghost} className={card}>
          <TaskText task={task} />
        </Ghost>
      )}
    </div>
  );
}

function TaskText({ task }: { task: Task }) {
  const all = useStore((s) => s.runs);
  const runs = all.filter((r) => r.taskId === task.id);
  const expiry = useStore((s) => s.settings.runExpiryMinutes);
  // The one it's waiting on: in progress, or to review.
  const open = runs.find((r) => ["running", "review"].includes(runState(r, expiry)));
  /** From 1, or 0 if it isn't in the queue. */
  const place = useStore((s) => (s.due && !("error" in s.due) ? s.due.tasks.findIndex((t) => t.taskId === task.id) + 1 : 0));
  const queued = place === 1 ? "Next in the queue" : `Number ${place} in the queue`;
  const actionItems = useStore((s) => s.actionItems);
  const todo = actionItems.filter((item) => !item.doneAt && runs.some((r) => r.suggestions.some((one) => one.id === item.suggestionId)));
  return (
    <>
      <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-fg-faint" />
      <span className="min-w-0 flex-1">
        <span className={cn(title, "block break-words", task.disabled && "text-fg-subtle!")}>{task.title}</span>
        {task.notes && (
          <span data-notes className="block">
            <Markdown text={task.notes} className={cn(notes, "line-clamp-3")} />
          </span>
        )}
        <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 empty:hidden">
          {open ? (
            <span data-run={open.id} className={cn(marker, "text-accent")}>
              <RunIcon run={open} /> {stateLabel[runState(open, expiry)]}
            </span>
          ) : (
            place > 0 && (
              <Tooltip label={queued}>
                <span data-due role="img" aria-label={queued} className={cn(marker, "min-h-4 text-fg-subtle")}>
                  <QueueIcon place={place} />
                </span>
              </Tooltip>
            )
          )}
          {task.message && (
            <Tooltip
              label={
                <>
                  <span className="block font-medium text-fg">Message for the next run</span>
                  <Markdown text={task.message} className="line-clamp-12" />
                </>
              }
            >
              <span data-message role="img" aria-label="Message for the next run" className={cn(marker, "min-h-4 text-fg-subtle")}>
                <MessageSquare className="size-3.5" />
              </span>
            </Tooltip>
          )}
          {task.disabled && (
            <span className={cn(marker, "text-fg-subtle")}>
              <PowerOff className="size-3.5" /> Disabled
            </span>
          )}
          {task.schedule && (
            <span data-schedule className={cn(marker, "text-fg-subtle")}>
              <CalendarClock className="size-3.5" /> {scheduleText(task.schedule)}
            </span>
          )}
          {todo.length > 0 && (
            <span data-todo={todo[0].id} className={cn(marker, "text-fg-subtle")}>
              <ListTodo className="size-3.5" /> {todo.length} to do
            </span>
          )}
        </span>
      </span>
    </>
  );
}

/** The card with its title and description to write in, and the message for its next run if that's what you came for. */
function TaskEditor({ task, field, fresh }: { task: Task; field: "title" | "notes" | "message"; fresh?: boolean }) {
  const edit = useStore((s) => s.edit);
  const update = useStore((s) => s.updateTask);
  const tell = useStore((s) => s.setTaskMessage);
  const done = () => edit(null);
  return (
    // `relative` gives it a layer of its own. Without one, WebKit leaves part of it on the board once it's gone.
    <div data-card data-editor className={cn(card, "relative border-accent")}>
      <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-fg-faint" />
      <div className="flex min-w-0 flex-1 flex-col">
        <Editable label="Routine" value={task.title} focus={field === "title"} fresh={fresh} onSave={(title) => void update(task.id, { title })} onDone={done} className={title} />
        <Editable label="Description" value={task.notes ?? ""} multiline placeholder={describeRoutine} focus={field === "notes"} onSave={(notes) => void update(task.id, { notes })} onDone={done} className={notes} />
        {field === "message" && (
          <div className="mt-2.5 border-t border-border pt-2 text-[12px] leading-[17px] text-fg-muted">
            <p className="mb-0.5 text-[11px] leading-4 text-fg-subtle">Message for the next run</p>
            <Editable label="Message for the next run" value={task.message} multiline placeholder="Add a message" focus onSave={(text) => void tell(task.id, text)} onDone={done} />
          </div>
        )}
      </div>
    </div>
  );
}

/** What a task can have done to it besides writing in it: whether it's enabled, a message for its next run, its schedule, its history, whether it suggests tasks, the other way to move it, and deleting it. */
function TaskMenu({ task }: { task: Task }) {
  const areas = useStore((s) => s.areas);
  const update = useStore((s) => s.updateTask);
  const remove = useStore((s) => s.deleteTask);
  const disable = useStore((s) => s.setTaskDisabled);
  const setNoSuggestions = useStore((s) => s.setTaskNoSuggestions);
  const edit = useStore((s) => s.edit);
  const set = useStore((s) => s.set);
  const hasRuns = useStore((s) => s.runs.some((r) => r.taskId === task.id));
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
            {/* The menu stays open when something in it is switched, to show that it did. */}
            <button type="button" role="switch" aria-checked={!task.disabled} onClick={() => void disable(task.id, !task.disabled)} className={item}>
              <Power className="size-3.5" />
              <span className="flex-1">Enabled</span>
              <Switch checked={!task.disabled} />
            </button>
            <MenuLine />
            <button
              type="button"
              onClick={() => {
                close();
                edit({ type: "task", id: task.id, field: "message" });
              }}
              className={item}
            >
              <MessageSquare className="size-3.5" />
              Message for the next run
            </button>
            <button
              type="button"
              onClick={() => {
                close();
                set({ scheduleOf: task.id });
              }}
              className={item}
            >
              <CalendarClock className="size-3.5" />
              {task.schedule ? "Change schedule" : "Set a schedule"}
            </button>
            <button
              type="button"
              onClick={() => {
                close();
                set({ history: { taskId: task.id } });
              }}
              className={item}
            >
              <History className="size-3.5" />
              Run history
            </button>
            <button type="button" role="switch" aria-checked={!task.noSuggestions} onClick={() => void setNoSuggestions(task.id, !task.noSuggestions)} className={item}>
              <ListTodo className="size-3.5" />
              <span className="flex-1">Suggested tasks</span>
              <Switch checked={!task.noSuggestions} />
            </button>
            <MenuLine />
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
            <DeleteItem
              label="Delete routine"
              title={`Delete “${task.title}”?`}
              warning={hasRuns ? "This also deletes its run history. It can't be undone." : "This can't be undone."}
              close={close}
              onDelete={() => void remove(task.id)}
            />
          </>
        );
      }}
    </BoardMenu>
  );
}
