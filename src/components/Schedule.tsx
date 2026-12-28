import { Plus, X } from "lucide-react";
import { useState } from "react";
import { dayNames, scheduleText } from "../lib/schedule";
import { cn } from "../lib/utils";
import { useStore } from "../store";
import type { Task } from "../types";
import { Sheet } from "./Dialogs";
import { Button, IconButton } from "./ui";

/** Where a routine gets times of its own, or goes back to the queue. */
export function ScheduleDialog() {
  const task = useStore((s) => s.tasks.find((t) => t.id === s.scheduleOf));
  return task ? <ScheduleForm key={task.id} task={task} /> : null;
}

const choice = "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5";

function ScheduleForm({ task }: { task: Task }) {
  const set = useStore((s) => s.set);
  const save = useStore((s) => s.setTaskSchedule);
  const agent = useStore((s) => s.settings.agent);
  const saveError = useStore((s) => s.saveError);
  const [on, setOn] = useState(!!task.schedule);
  const [days, setDays] = useState(task.schedule?.days ?? [7]);
  const [times, setTimes] = useState(task.schedule?.times ?? ["09:00"]);
  const [failed, setFailed] = useState(false);
  const close = () => set({ scheduleOf: null });
  const schedule = { days, times: [...new Set(times)].filter(Boolean).sort() };
  const missing = !on ? null : !days.length ? "Pick a day." : !schedule.times.length ? "Pick a time." : null;
  const submit = async () => {
    if (missing) return;
    await save(task.id, on ? schedule : null);
    // What was picked stays here until it's saved.
    if (useStore.getState().saveError) setFailed(true);
    else close();
  };
  const option = (value: boolean, label: string, note: string) => (
    <label className={cn(choice, on === value ? "border-accent bg-accent-soft" : "border-border hover:border-border-strong")}>
      <input type="radio" name="when" checked={on === value} onChange={() => setOn(value)} className="mt-[3px] accent-accent" />
      <span>
        <span className="block text-[13px] leading-[18px] font-medium text-fg">{label}</span>
        <span className="block text-[12px] leading-[18px] text-fg-subtle">{note}</span>
      </span>
    </label>
  );
  return (
    <Sheet open onClose={close} keep title="When it runs" className="w-[460px] max-w-[calc(100vw-32px)]">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="mt-0.5 truncate text-[12px] text-fg-subtle">{task.title}</p>
        <div className="mt-4 flex flex-col gap-2">
          {option(false, "In the queue", "When its turn comes, and once you've reviewed its last report.")}
          {option(true, "On a schedule", "At times you pick, before the queue and however many runs are open.")}
        </div>
        {on && (
          <>
            <div role="group" aria-label="Days" className="mt-4 flex gap-1.5">
              {dayNames.map((name, i) => {
                const picked = days.includes(i + 1);
                return (
                  <button
                    key={name}
                    type="button"
                    aria-label={name}
                    aria-pressed={picked}
                    onClick={() => setDays(picked ? days.filter((d) => d !== i + 1) : [...days, i + 1].sort())}
                    className={cn("h-8 flex-1 rounded-md border text-[12px] font-medium", picked ? "border-accent bg-accent-soft text-accent" : "border-border text-fg-subtle hover:border-border-strong hover:text-fg")}
                  >
                    {name.slice(0, 3)}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {times.map((time, i) => (
                <span key={i} className="flex items-center">
                  <input
                    type="time"
                    aria-label={`Time ${i + 1}`}
                    value={time}
                    onChange={(e) => setTimes(times.map((t, at) => (at === i ? e.target.value : t)))}
                    className="tabular h-8 rounded-md border border-border bg-bg-inset px-2 text-[13px] text-fg outline-none focus:border-accent"
                  />
                  {times.length > 1 && (
                    <IconButton label="Remove this time" onClick={() => setTimes(times.filter((_, at) => at !== i))}>
                      <X className="size-3.5" />
                    </IconButton>
                  )}
                </span>
              ))}
              <Button onClick={() => setTimes([...times, "18:00"])}>
                <Plus className="size-3.5" /> Add time
              </Button>
            </div>
          </>
        )}
        <p className="mt-4 text-[12px] leading-[18px] text-fg-subtle">
          {missing ??
            (on ? (
              <>
                {scheduleText(schedule)}. {agent ? `It starts when your agent next looks for a routine, which it does ${agent.pace}.` : "It starts when an agent next looks for a routine. None is connected yet."} If several times are missed, it runs once.
              </>
            ) : null)}
          {on && !task.agentPrompt && " It needs an agent prompt before it can run."}
        </p>
        {failed && saveError && (
          <p role="alert" className="mt-2 text-[12px] break-words text-del">
            {saveError}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!!missing}>
            Save
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
