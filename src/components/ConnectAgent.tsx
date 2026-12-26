import { Bot, X } from "lucide-react";
import { useRef, useState, type ComponentProps } from "react";
import { cn } from "../lib/utils";
import { useStore } from "../store";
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
  { name: "every 5 minutes", cron: "*/5 * * * *", means: "Up to 288 tasks a day", tick: "5 min" },
  { name: "every 10 minutes", cron: "*/10 * * * *", means: "Up to 144 tasks a day" },
  { name: "every 15 minutes", cron: "*/15 * * * *", means: "Up to 96 tasks a day" },
  { name: "every 30 minutes", cron: "*/30 * * * *", means: "Up to 48 tasks a day" },
  { name: "every hour", cron: "7 * * * *", means: "Up to 24 tasks a day", tick: "1 hour" },
  { name: "every 2 hours", cron: "7 */2 * * *", means: "Up to 12 tasks a day" },
  { name: "every 3 hours", cron: "7 */3 * * *", means: "Up to 8 tasks a day" },
  { name: "every 4 hours", cron: "7 */4 * * *", means: "Up to 6 tasks a day" },
  { name: "every 6 hours", cron: "7 */6 * * *", means: "Up to 4 tasks a day", tick: "6 hours" },
  { name: "every 8 hours", cron: "7 */8 * * *", means: "Up to 3 tasks a day" },
  { name: "every 12 hours", cron: "7 9,21 * * *", means: "At about 9:00 and 21:00" },
  { name: "once a day", cron: "7 9 * * *", means: "At about 9:00", tick: "1 day" },
  { name: "twice a week", cron: "7 9 * * 1,4", means: "Mondays and Thursdays at about 9:00" },
  { name: "once a week", cron: "7 9 * * 1", means: "Mondays at about 9:00", tick: "1 week" },
];
const HOURLY = 4;
const LAST = paces.length - 1;

const ROSHI = "/Applications/Roshi.app/Contents/MacOS/roshi";

/**
 * The prompt in three parts: the one in the middle is the schedule. The task's ID stays the same, so
 * that pasting it again changes the schedule there is. At the end the agent says that it's scheduled,
 * which is how Roshi knows.
 */
const promptFor = ({ name, cron }: Pace): [string, string, string] => [
  `Set up a local scheduled task that works through my Roshi tasks, or update it if I already have it.

Task ID: roshi-next-task
`,
  `Schedule: ${name} (cron ${cron}, my local time)`,
  `

First look for that ID in my scheduled tasks. If it's there, change its schedule to the one above, and its instructions if they differ from those below. Otherwise create it. Never make a second one.

It has to run on this Mac. A cloud task can't reach Roshi's data, and a /loop ends with its session.

Instructions for each run:
"""
Do the next due task in Roshi. Do one task, then stop.

1. Run: ${ROSHI} task next --model <your model ID>
   If it says nothing is due, stop there.
2. Do what it prints. Keep files you make in a new temporary folder.
3. Hand in the result the way it describes, with ${ROSHI} in place of roshi.

If you can't finish the task, hand in what you found and what stopped you.
"""

Once it's scheduled, and only then, let Roshi know:
${ROSHI} agent connected --pace "${name}"

Then tell me when it runs next, and remind me to use Run now once, so I can approve the tools it needs.`,
];

/** Opens the dialog, until an agent is connected: from then on that's in Settings. It's in the same corner of the board and of the due tasks. */
export function ConnectAgentButton(props: ComponentProps<"button">) {
  const set = useStore((s) => s.set);
  const none = useStore((s) => s.settings.agent === null);
  if (!none) return null;
  return (
    <Button variant="outline" onClick={() => set({ connectOpen: true })} {...props}>
      <Bot className="size-3.5" /> Connect agent
    </Button>
  );
}

/** How an agent gets to work on the due tasks by itself: a prompt that schedules it, at the pace you pick. */
export function ConnectAgentDialog() {
  const open = useStore((s) => s.connectOpen);
  return open ? <ConnectAgent /> : null;
}

function ConnectAgent() {
  const set = useStore((s) => s.set);
  const runLimit = useStore((s) => s.settings.runLimit);
  const agent = useStore((s) => s.settings.agent);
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
  const [before, schedule, after] = promptFor(pace);
  const close = () => set({ connectOpen: false });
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
    <Sheet open onClose={close} title={known ? "Change how often your agent works" : "Connect agent"} className="flex max-h-[85vh] w-[600px] max-w-[calc(100vw-32px)] flex-col">
      <p className="mt-0.5 max-w-[62ch] pr-6 text-[12px] leading-[18px] text-fg-subtle">
        Paste this prompt into a Claude Code session in the Claude app. {known ? `It changes the schedule there is, which does a task ${known.pace}.` : "It schedules an agent that does your next due task each time it runs."}
      </p>

      <div className="mt-5 flex items-baseline justify-between">
        <label htmlFor="pace" className="text-[13px] text-fg-muted">
          Do a task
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
        {pace.means}. Agents pause at {runLimit} open {runLimit === 1 ? "run" : "runs"} until you review one.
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
              Connected. Your agent does a task {done.pace}. You can change that in Settings.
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
