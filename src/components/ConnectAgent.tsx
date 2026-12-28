import { Bot, X } from "lucide-react";
import { useRef, useState, type ComponentProps } from "react";
import { schedulePrompt } from "../lib/agent";
import { cn } from "../lib/utils";
import { settingsIn, useStore } from "../store";
import { Sheet } from "./Dialogs";
import { Button, IconButton } from "./ui";

interface Pace {
  name: string;
  cron: string;
  /** What it comes to: how many tasks, or when. */
  means: string;
  /** Under the slider, for some. */
  tick?: string;
}

/**
 * How often an agent can do a task. The steps get longer along the slider, and each is one that cron
 * repeats evenly. From an hour on they avoid the full hour, when everyone's schedules start.
 */
const paces: Pace[] = [
  { name: "every 5 minutes", cron: "*/5 * * * *", means: "Up to 288 routines a day", tick: "5 min" },
  { name: "every 10 minutes", cron: "*/10 * * * *", means: "Up to 144 routines a day" },
  { name: "every 15 minutes", cron: "*/15 * * * *", means: "Up to 96 routines a day" },
  { name: "every 30 minutes", cron: "*/30 * * * *", means: "Up to 48 routines a day" },
  { name: "every hour", cron: "7 * * * *", means: "Up to 24 routines a day", tick: "1 hour" },
  { name: "every 2 hours", cron: "7 */2 * * *", means: "Up to 12 routines a day" },
  { name: "every 3 hours", cron: "7 */3 * * *", means: "Up to 8 routines a day" },
  { name: "every 4 hours", cron: "7 */4 * * *", means: "Up to 6 routines a day" },
  { name: "every 6 hours", cron: "7 */6 * * *", means: "Up to 4 routines a day", tick: "6 hours" },
  { name: "every 8 hours", cron: "7 */8 * * *", means: "Up to 3 routines a day" },
  { name: "every 12 hours", cron: "7 9,21 * * *", means: "At about 9:00 and 21:00" },
  { name: "once a day", cron: "7 9 * * *", means: "At about 9:00", tick: "1 day" },
  { name: "twice a week", cron: "7 9 * * 1,4", means: "Mondays and Thursdays at about 9:00" },
  { name: "once a week", cron: "7 9 * * 1", means: "Mondays at about 9:00", tick: "1 week" },
];
const HOURLY = 4;
const LAST = paces.length - 1;

/** Opens the dialog, until an agent is connected: from then on that's in Settings. It's in the same corner of the board and of the due tasks. */
export function ConnectAgentButton({ of, ...props }: ComponentProps<"button"> & { /** The workspace, if it isn't the one that's open. */ of?: string }) {
  const set = useStore((s) => s.set);
  const workspace = useStore((s) => of ?? s.workspace);
  const none = useStore((s) => settingsIn(s, workspace)?.agent === null);
  if (!none) return null;
  return (
    <Button variant="outline" onClick={() => set({ connectOpen: workspace })} {...props}>
      <Bot className="size-3.5" /> Connect agent
    </Button>
  );
}

/** How an agent gets to work on the due tasks by itself: a prompt that schedules it, at the pace you pick. */
export function ConnectAgentDialog() {
  const open = useStore((s) => s.connectOpen);
  return open ? <ConnectAgent of={open} /> : null;
}

function ConnectAgent({ of }: { of: string }) {
  const set = useStore((s) => s.set);
  const runLimit = useStore((s) => settingsIn(s, of)!.runLimit);
  const agent = useStore((s) => settingsIn(s, of)!.agent);
  const workspace = useStore((s) => s.workspaces.find((w) => w.id === of)!);
  // As it was when the dialog opened: what the agent says since then is that it's done.
  const [known] = useState(agent);
  const done = agent && agent.connectedAt !== known?.connectedAt ? agent : null;
  const [at, setAt] = useState(() => {
    const now = paces.findIndex((p) => p.name === known?.pace);
    return now < 0 ? HOURLY : now;
  });
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const prompt = useRef<HTMLPreElement>(null);
  const pace = paces[at];
  const [before, schedule, after] = schedulePrompt(workspace, pace.name, pace.cron);
  const close = () => set({ connectOpen: null });
  const pick = (next: number) => {
    setAt(next);
    setCopied(null);
  };
  const copy = async () => {
    // Where the clipboard is refused, what's selected can still be copied, by this or by ⌘C.
    const ok = await navigator.clipboard.writeText(before + schedule + after).then(
      () => true,
      () => {
        getSelection()?.selectAllChildren(prompt.current!);
        return document.execCommand("copy");
      },
    );
    setCopied(ok ? "yes" : "no");
  };
  return (
    <Sheet open onClose={close} title={known ? `Change how often your agent works in “${workspace.name}”` : `Connect agent to “${workspace.name}”`} className="flex max-h-[85vh] w-[600px] max-w-[calc(100vw-32px)] flex-col">
      <p className="mt-0.5 max-w-[62ch] pr-6 text-[12px] leading-[18px] text-fg-subtle">
        Paste this prompt into a Claude Code session in the Claude app. {known ? `It changes the schedule there is, which looks for a routine ${known.pace}.` : "It schedules an agent that does this workspace's next routine each time it runs: one whose scheduled time has come, or else the next in the queue."}
      </p>

      <div className="mt-5 flex items-baseline justify-between">
        <label htmlFor="pace" className="text-[13px] text-fg-muted">
          Look for a routine
        </label>
        <output htmlFor="pace" className="text-[20px] leading-7 font-semibold text-fg">
          {pace.name}
        </output>
      </div>
      <input
        id="pace"
        type="range"
        min={0}
        max={LAST}
        value={at}
        aria-valuetext={pace.name}
        onChange={(e) => pick(Number(e.target.value))}
        className="mt-1.5 h-5 w-full shrink-0 accent-accent"
      />
      {/* As far in from each side as the middle of the slider's thumb gets. */}
      <div aria-hidden className="relative mx-2 h-[18px] shrink-0 text-[12px] text-fg-subtle">
        {paces.map(
          ({ tick }, i) =>
            tick && (
              <span key={tick} className={cn("absolute whitespace-nowrap", i === 0 ? "-ml-2" : i === LAST ? "-mr-2" : "-translate-x-1/2")} style={i === LAST ? { right: 0 } : { left: `${(i / LAST) * 100}%` }}>
                {tick}
              </span>
            ),
        )}
      </div>
      <p className="mt-2 text-[12px] leading-[18px] text-fg-subtle">
        {pace.means}. The queue pauses at {runLimit} open {runLimit === 1 ? "run" : "runs"} until you review one. Routines on a schedule start the first time the agent looks after they're due, one each time.
      </p>

      <pre
        ref={prompt}
        tabIndex={0}
        aria-label="Prompt"
        className="selectable mt-4 h-64 min-h-24 overflow-y-auto rounded-md border border-border bg-bg-inset px-3 py-2.5 font-mono text-[12px] leading-5 break-words whitespace-pre-wrap text-fg-muted outline-none focus:border-accent"
      >
        {before}
        <mark className="rounded bg-accent-soft box-decoration-clone py-0.5 text-fg">{schedule}</mark>
        {after}
      </pre>

      <div className="mt-4 flex items-center gap-4">
        <p role="status" className="flex-1 text-[12px] leading-[18px] text-fg-subtle">
          {done ? (
            <span className="text-add">
              Connected. Your agent looks for a routine {done.pace}. You can change that in Settings.
            </span>
          ) : copied === "yes" ? (
            "Now paste it in Claude. Roshi shows here when the agent is scheduled."
          ) : (
            "It runs on this Mac while the Claude app is open and the Mac is awake."
          )}
        </p>
        <Button variant="primary" className="min-w-28 justify-center" onClick={() => (done ? close() : void copy())}>
          <span aria-live="polite">{done ? "Done" : copied === "yes" ? "Copied" : copied === "no" ? "Press ⌘C" : "Copy prompt"}</span>
        </Button>
      </div>
      {/* Last, so that the dialog opens with the slider in focus. */}
      <IconButton label="Close" shortcut="Esc" className="absolute top-4 right-4" onClick={close}>
        <X className="size-4" />
      </IconButton>
    </Sheet>
  );
}
