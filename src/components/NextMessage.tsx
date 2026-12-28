import { useState } from "react";
import { cn } from "../lib/utils";
import { useStore } from "../store";
import type { Task } from "../types";
import { Editable } from "./Editable";
import { Markdown } from "./Markdown";

/** What you tell a task's next run, and only that one. Clicking it writes in it. */
export function NextMessage({ task, className }: { task: Task; className?: string }) {
  const save = useStore((s) => s.setTaskMessage);
  const [writing, setWriting] = useState(false);
  const text = "text-[13px] leading-5 text-fg-muted";
  // Long ones scroll, and it's as large while it's written, so that what's below stays under the pointer.
  const box = "max-h-40 w-full overflow-y-auto rounded-lg border bg-bg px-3 py-2 text-left";
  return (
    <section aria-label="Message for the next run" className={className}>
      <h3 className="mb-1.5 text-[12px] text-fg-subtle">
        <span className="font-semibold text-fg-muted">Message for the next run.</span> Only that run gets it.
      </h3>
      {writing ? (
        <div className={cn(box, "border-accent")}>
          <Editable label="Message for the next run" value={task.message} multiline placeholder="Add a message" focus onSave={(message) => void save(task.id, message)} onDone={() => setWriting(false)} className={text} />
        </div>
      ) : (
        <button type="button" onClick={() => setWriting(true)} className={cn(box, "block cursor-text border-border transition-colors hover:border-border-strong")}>
          {task.message ? <Markdown text={task.message} className={text} /> : <span className={cn(text, "text-fg-faint!")}>Add a message</span>}
        </button>
      )}
    </section>
  );
}
