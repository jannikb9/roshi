import { ArrowUp, CircleCheck, ExternalLink, EyeOff, Lightbulb, MonitorPlay, OctagonAlert, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { cn, timeAgo } from "../lib/utils";
import { useStore } from "../store";
import type { Evidence, Item } from "../types";
import { severityLabel, severityTone } from "./Card";
import { Button, IconButton, Kbd, Prose, RunnerIcon, runnerName, SourceIcon } from "./ui";

/**
 * The focused problem or finding in full: what was observed, the evidence, where it came from,
 * and a thread with the agent that reported it. It has no "suggested fix": Roshi reports.
 */
export function Inspector({ item }: { item: Item }) {
  const s = useStore();
  const area = s.areas.find((a) => a.id === item.areaId)!;
  const space = s.spaces.find((sp) => sp.id === area.spaceId)!;
  const task = s.tasks.find((t) => t.id === item.taskId)!;
  const runner = task.runner ?? "claude";
  const problem = item.kind === "problem";
  const tone = problem ? severityTone[item.severity ?? "low"].text : "text-merged";
  const Icon = problem ? OctagonAlert : Lightbulb;

  return (
    <aside className="flex h-full w-[400px] shrink-0 flex-col border-l border-border-subtle bg-bg">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border-subtle pr-2 pl-4">
        <span className={cn("flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase", tone)}>
          <Icon className="size-3.5" />
          {problem ? `Problem · ${severityLabel[item.severity ?? "low"]}` : "Finding"}
        </span>
        <span className="tabular text-[12px] text-fg-faint">#{item.id.slice(1)}</span>
        <IconButton label="Close" shortcut="Esc" className="ml-auto" onClick={s.stepOut}>
          <X className="size-4" />
        </IconButton>
      </div>

      <div className="selectable min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <h2 className="text-[16px] leading-[22px] font-semibold text-fg">{item.title}</h2>
        {item.stat && (
          <div className="mt-3 rounded-lg bg-merged-soft px-3 py-2.5">
            <div className="tabular font-mono text-[26px] leading-none font-semibold text-fg">{item.stat.value}</div>
            <div className="mt-1.5 text-[12px] text-fg-subtle">{item.stat.label}</div>
          </div>
        )}

        <Heading>Observed</Heading>
        <p className="text-[13px] leading-5 text-fg-muted">
          <Prose text={item.body} />
        </p>

        <Heading>
          Evidence
          {item.of && (
            <span className="tabular font-normal tracking-normal text-fg-subtle normal-case">
              seen {item.seen} {item.of}
            </span>
          )}
        </Heading>
        <EvidenceList evidence={item.evidence} tone={problem ? severityTone[item.severity ?? "low"].bar : "bg-merged"} />

        <Heading>Reported by</Heading>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12px]">
          <dt className="text-fg-subtle">Space</dt>
          <dd className="flex items-center gap-1.5 text-fg-muted">
            {space.name}
            <span className="text-fg-faint">·</span>
            <SourceIcon source={area.source} className="size-3 text-fg-subtle" />
            {area.name}
          </dd>
          <dt className="text-fg-subtle">Task</dt>
          <dd className="text-fg-muted">{task.title}</dd>
          <dt className="text-fg-subtle">Agent</dt>
          <dd className="flex items-center gap-1.5 text-fg-muted">
            <RunnerIcon runner={runner} className="size-3" />
            {runnerName[runner]}
            <span className="text-fg-faint">·</span>
            {timeAgo(item.at, s.now) === "now" ? "just now" : `${timeAgo(item.at, s.now)} ago`}
          </dd>
        </dl>

        <Heading>Ask the agent</Heading>
        <div className="flex flex-col gap-3">
          {item.thread.map((message, i) => (
            <div key={i} className="text-[13px] leading-5">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
                {message.from === "agent" && <RunnerIcon runner={runner} className="size-3" />}
                {message.from === "you" ? "You" : runnerName[runner]}
                <span className="font-normal text-fg-faint">{timeAgo(message.at, s.now)}</span>
              </div>
              <div className="mt-0.5 text-fg-muted">
                <Prose text={message.text} />
              </div>
            </div>
          ))}
          <Ask key={item.id} onAsk={(text) => s.ask(item.id, text)} runner={runnerName[runner]} />
        </div>
      </div>

      <div className="flex h-12 shrink-0 items-center justify-end gap-2 border-t border-border-subtle px-3">
        {item.state === "open" ? (
          <>
            <Button variant="ghost" onClick={() => s.settle(item.id, "dismissed")}>
              <EyeOff className="size-3.5" /> Dismiss <Kbd>D</Kbd>
            </Button>
            <Button variant="outline" onClick={() => s.settle(item.id, "resolved")}>
              <CircleCheck className="size-3.5 text-add" /> Resolve <Kbd>E</Kbd>
            </Button>
          </>
        ) : (
          <>
            <span className="mr-auto pl-1 text-[12px] text-fg-subtle">{item.state === "resolved" ? "Resolved" : "Dismissed"}: no longer counts toward the limit</span>
            <Button variant="outline" onClick={() => s.settle(item.id, "open")}>
              <RotateCcw className="size-3.5" /> Reopen
            </Button>
          </>
        )}
      </div>
    </aside>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-5 mb-2 flex items-baseline gap-2 text-[11px] font-semibold tracking-wide text-fg-faint uppercase select-none">{children}</h3>;
}

function EvidenceList({ evidence, tone }: { evidence: Evidence[]; tone: string }) {
  let stepNumber = 0;
  return (
    <div className="flex flex-col gap-2">
      {evidence.map((e, i) => {
        if (e.kind === "chart") return <Chart key={i} evidence={e} tone={tone} />;
        if (e.kind === "step") {
          stepNumber++;
          return (
            <div key={i} className="flex gap-2.5 text-[13px] leading-5">
              <span className="tabular mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-bg-active text-[10px] font-semibold text-fg-subtle">{stepNumber}</span>
              <div>
                <div className="text-fg-muted">
                  <Prose text={e.label} />
                </div>
                {e.detail && <div className="text-[12px] text-fg-subtle">{e.detail}</div>}
              </div>
            </div>
          );
        }
        return (
          <div key={i} className="group flex gap-2.5 rounded-md border border-border-subtle bg-bg-raised px-2.5 py-2">
            <MonitorPlay className="mt-0.5 size-3.5 shrink-0 text-fg-subtle" />
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium text-fg-muted">{e.label}</div>
              {e.detail && (
                <div className="mt-0.5 text-[12px] leading-[18px] text-fg-subtle">
                  <Prose text={e.detail} />
                </div>
              )}
            </div>
            <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-fg-faint opacity-0 group-hover:opacity-100" />
          </div>
        );
      })}
    </div>
  );
}

function Chart({ evidence, tone }: { evidence: Evidence; tone: string }) {
  const bars = evidence.bars ?? [];
  const max = Math.max(...bars);
  return (
    <figure className="rounded-md border border-border-subtle bg-bg-raised px-3 pt-3 pb-2.5">
      <div className="flex h-20 items-end gap-1">
        {bars.map((value, i) => (
          <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            {bars.length <= 8 && <span className="tabular text-[10px] text-fg-subtle">{value}</span>}
            <span className={cn("w-full max-w-10 rounded-t-[3px]", i === evidence.highlight ? tone : "bg-border-strong")} style={{ height: `${(value / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <figcaption className="mt-2 text-[11px] leading-4 text-fg-subtle">{evidence.label}</figcaption>
    </figure>
  );
}

function Ask({ onAsk, runner }: { onAsk: (text: string) => void; runner: string }) {
  const [text, setText] = useState("");
  const send = () => {
    if (!text.trim()) return;
    onAsk(text.trim());
    setText("");
  };
  return (
    <div className="flex items-end gap-2 rounded-md border border-border bg-bg-inset py-1.5 pr-1.5 pl-2.5 focus-within:border-accent">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
        rows={1}
        placeholder={`Ask ${runner} what it saw…`}
        className="min-h-6 flex-1 resize-none bg-transparent text-[13px] leading-6 text-fg outline-none placeholder:text-fg-faint"
      />
      <button type="button" aria-label="Send" disabled={!text.trim()} onClick={send} className="grid size-6 place-items-center rounded-md bg-accent text-accent-fg disabled:bg-bg-active disabled:text-fg-faint">
        <ArrowUp className="size-3.5" />
      </button>
    </div>
  );
}
