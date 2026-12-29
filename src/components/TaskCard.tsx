import { Bot, CalendarClock, CircleDashed, Clock, Ellipsis, History, ListTodo, MessageSquare, Power, PowerOff } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { scheduleText } from "../lib/schedule";
import { cn, runState } from "../lib/utils";
import { useStore, type Place } from "../store";
import type { Task } from "../types";
import { Editable } from "./Editable";
import { BoardMenu, DeleteItem, MenuLine } from "./LookMenu";
import { Markdown } from "./Markdown";
import { RunIcon, stateLabel } from "./RunHistory";
import { GroupIcon, Switch, Tooltip } from "./ui";
import { Ghost, useDrag } from "./useDrag";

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
const message = "mt-1.5 gap-1.5 text-[12px] leading-[17px]";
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
    if (on.closest("[data-prompt]")) return set({ promptOf: task.id });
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
  const due = useStore((s) => (s.due && !("error" in s.due) ? s.due : null));
  const place = due ? due.tasks.findIndex((t) => t.taskId === task.id) : -1;
  const actionItems = useStore((s) => s.actionItems);
  const todo = actionItems.filter((item) => !item.doneAt && runs.some((r) => r.suggestions.some((one) => one.id === item.suggestionId)));
  return (
    <>
      <span className="mt-0.5 flex shrink-0 flex-col gap-1.5">
        <CircleDashed className="size-3.5 text-fg-faint" />
        {task.agentPrompt && (
          <Tooltip label="Has instructions" side="left">
            <span data-prompt className="text-fg-subtle hover:text-fg">
              <Bot role="img" aria-label="Has instructions" className="size-3.5" />
            </span>
          </Tooltip>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn(title, "block break-words", task.disabled && "text-fg-subtle!")}>{task.title}</span>
        {task.notes && (
          <span data-notes className="block">
            <Markdown text={task.notes} className={cn(notes, "line-clamp-3")} />
          </span>
        )}
        {task.message && (
          <span data-message className={cn(message, "flex text-fg-muted")}>
            <MessageSquare role="img" aria-label="Message for the next run" className="mt-0.5 size-3.5 shrink-0 text-accent" />
            <Markdown text={task.message} className="line-clamp-3 min-w-0 flex-1" />
          </span>
        )}
        <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 empty:hidden">
          {open ? (
            <span data-run={open.id} className={cn(marker, "text-accent")}>
              <RunIcon run={open} /> {stateLabel[runState(open, expiry)]}
            </span>
          ) : (
            due &&
            place >= due.slots && (
              <span data-due className={cn(marker, "text-fg-subtle")}>
                <Clock className="size-3.5" /> Number {place + 1} in line
              </span>
            )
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

/** The card with its title and details to write in, and on its left the way to its instructions if it has some. */
function TaskEditor({ task, field, fresh }: { task: Task; field: "title" | "notes" | "message"; fresh?: boolean }) {
  const edit = useStore((s) => s.edit);
  const update = useStore((s) => s.updateTask);
  const tell = useStore((s) => s.setTaskMessage);
  const set = useStore((s) => s.set);
  // Without a message, only the menu leads to writing one. As it was at first, so a run that takes the message doesn't take the field away.
  const [hasMessage] = useState(() => !!task.message || field === "message");
  const done = () => edit(null);
  return (
    // `relative` gives it a layer of its own. Without one, WebKit leaves part of it on the board once it's gone.
    <div data-card data-editor className={cn(card, "relative border-accent")}>
      {/* The text keeps the focus until the dialog takes it, which saves it. By keyboard the menu leads there. */}
      <div className="mt-0.5 flex shrink-0 flex-col gap-1.5">
        <CircleDashed className="size-3.5 text-fg-faint" />
        {task.agentPrompt && (
          <Tooltip label="Edit instructions" side="left">
            <button
              type="button"
              tabIndex={-1}
              aria-label="Edit instructions"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => set({ promptOf: task.id })}
              className="-m-1 rounded p-1 text-fg-subtle hover:bg-bg-hover hover:text-fg"
            >
              <Bot aria-hidden className="size-3.5" />
            </button>
          </Tooltip>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <Editable label="Routine" value={task.title} focus={field === "title"} fresh={fresh} onSave={(title) => void update(task.id, { title })} onDone={done} className={title} />
        <Editable label="Details" value={task.notes ?? ""} multiline placeholder="Add details" focus={field === "notes"} onSave={(notes) => void update(task.id, { notes })} onDone={done} className={notes} />
        {hasMessage && (
          <div className={cn(message, "flex text-fg-muted")}>
            <MessageSquare aria-hidden className="mt-0.5 size-3.5 shrink-0 text-fg-faint" />
            <Editable label="Message for the next run" value={task.message} multiline placeholder="Add a message for the next run" focus={field === "message"} onSave={(text) => void tell(task.id, text)} onDone={done} className="min-w-0 flex-1" />
          </div>
        )}
      </div>
    </div>
  );
}

/** What a task can have done to it besides writing in it: its instructions, a message for its next run, its schedule, its history, whether it suggests tasks, disabling it, the other way to move it, and deleting it. */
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
            <button
              type="button"
              onClick={() => {
                close();
                set({ promptOf: task.id });
              }}
              className={item}
            >
              <Bot className="size-3.5" />
              {task.agentPrompt ? "Edit instructions" : "Add instructions"}
            </button>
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
            {/* The menu stays open, to show that it switched. */}
            <button type="button" role="switch" aria-checked={!task.noSuggestions} onClick={() => void setNoSuggestions(task.id, !task.noSuggestions)} className={item}>
              <ListTodo className="size-3.5" />
              <span className="flex-1">Suggested tasks</span>
              <Switch checked={!task.noSuggestions} />
            </button>
            <button
              type="button"
              onClick={() => {
                close();
                void disable(task.id, !task.disabled);
              }}
              className={item}
            >
              {task.disabled ? <Power className="size-3.5" /> : <PowerOff className="size-3.5" />}
              {task.disabled ? "Enable" : "Disable"}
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
