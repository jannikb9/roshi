import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "../lib/utils";
import { useStore } from "../store";
import { IconButton, RunnerIcon } from "./ui";

/** What agents run to talk to Roshi. It's the app binary with a subcommand, as `piccolo` is. */
const commands: [string, string][] = [
  ["roshi routine next --model <model>", "Starts a run of the routine on top of the queue and prints what to do."],
  ["roshi progress 12/40", "Reports how far the routine is."],
  ['roshi problem add --severity high --seen 9/31 "…"', "Reports a problem, with --evidence for each session, chart or step."],
  ['roshi finding add --stat "68%" "…"', "Reports a finding and its number."],
  ["roshi questions", "Lists what you asked about its items."],
  ["roshi reply <id> <answer>", "Answers in the item's thread."],
  ["roshi routine done <run> --result <file>", "Hands in the result, with any HTML pages and suggested tasks."],
  ["roshi routine update <run> --result <file>", "Changes a report that was handed in."],
];

/**
 * Everything that passed between Roshi and the agents in the sample, newest last, beside the
 * commands agents use. Roshi starts no agent: they ask for the next task. Only `roshi routine next`
 * and `roshi routine done` exist so far; the others are ideas.
 */
export function AgentLog() {
  const log = useStore((s) => s.log);
  const set = useStore((s) => s.set);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current!.scrollTop = list.current!.scrollHeight;
  }, [log.length]);

  return (
    <div className="@container flex h-60 shrink-0 border-t border-border bg-bg">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-9 shrink-0 items-center px-4 text-[11px] font-semibold tracking-wide text-fg-faint uppercase">Agent log</div>
        <div ref={list} className="selectable min-h-0 flex-1 overflow-y-auto px-4 pb-3 font-mono text-[11.5px] leading-5">
          {log.map((e) => (
            <div key={e.id} className="flex gap-3">
              <span className="tabular shrink-0 text-fg-faint">{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}</span>
              <span className="flex w-36 shrink-0 items-center gap-1.5 truncate text-fg-subtle">
                {e.who === "roshi" ? <span className="size-3 rounded-full border border-fg-faint" /> : <RunnerIcon runner={e.who} className="size-3" />}
                {e.who === "roshi" ? "roshi" : `${e.who} · ${e.session}`}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn(e.command === "hold" ? "text-warn" : e.who === "roshi" ? "text-accent" : "text-fg-muted")}>{e.command}</span>
                {e.note && <span className="text-fg-faint"> {e.note}</span>}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="w-[440px] shrink-0 overflow-y-auto @max-3xl:hidden border-l border-border-subtle px-4 pb-3">
        <div className="flex h-9 items-center text-[11px] font-semibold tracking-wide text-fg-faint uppercase">
          How agents report
          <IconButton label="Close" shortcut="L" className="ml-auto" onClick={() => set({ logOpen: false })}>
            <X className="size-4" />
          </IconButton>
        </div>
        <dl className="flex flex-col gap-2">
          {commands.map(([command, what]) => (
            <div key={command}>
              <dt className="font-mono text-[11.5px] text-fg-muted">{command}</dt>
              <dd className="text-[12px] text-fg-subtle">{what}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
