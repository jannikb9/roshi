import { Plug, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { scheduleName } from "../lib/agent";
import { cn } from "../lib/utils";
import { linearIn, settingsIn, useStore } from "../store";
import type { Priority, Settings as WorkspaceSettings, SettingsSection } from "../types";
import { ConnectAgentButton } from "./ConnectAgent";
import { SaveError, Sheet } from "./Dialogs";
import { KeychainNotice } from "./KeychainNotice";
import { priorities } from "./Priority";
import { expiryText } from "./RunHistory";
import { Button, IconButton } from "./ui";

const sections: [SettingsSection, string, typeof Plug][] = [
  ["general", "General", SlidersHorizontal],
  ["integrations", "Integrations", Plug],
];

/** How agents get tasks in a workspace, and the services it works with. */
export function Settings() {
  const section = useStore((s) => s.settingsOf);
  return section && <SettingsDialog section={section} />;
}

function SettingsDialog({ section }: { section: SettingsSection }) {
  const set = useStore((s) => s.set);
  // It opens with the workspace that's open. Picking another one leaves the board as it is.
  const [of, setOf] = useState(useStore.getState().workspace);
  const close = () => set({ settingsOf: null });
  return (
    <Sheet open onClose={close} title="Settings" className="flex h-[min(560px,85vh)] w-[min(760px,calc(100vw-48px))] flex-col">
      <div className="mt-3 -mx-5 -mb-5 flex min-h-0 flex-1 border-t border-border-subtle">
        <nav aria-label="Settings" className="w-44 shrink-0 border-r border-border-subtle p-2">
          <WorkspacePicker of={of} onPick={setOf} />
          {sections.map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-current={value === section}
              onClick={() => set({ settingsOf: value })}
              className={cn("mb-px flex h-8 w-full items-center gap-2 rounded-lg px-2 text-[13px]", value === section ? "bg-bg-active text-fg" : "text-fg-muted hover:bg-bg-hover")}
            >
              <Icon className="size-3.5" /> {label}
            </button>
          ))}
        </nav>
        {/* Another workspace's start afresh: what was typed or went wrong was about the one before. */}
        <div key={of} className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
          {section === "general" ? <General of={of} /> : <Integrations of={of} />}
        </div>
      </div>
      <SaveError />
      {/* Last, so that the dialog opens with the workspace or the sections in focus. */}
      <IconButton label="Close" shortcut="Esc" className="absolute top-4 right-4" onClick={close}>
        <X className="size-4" />
      </IconButton>
    </Sheet>
  );
}

/** Whose settings these are. */
function WorkspacePicker({ of, onPick }: { of: string; onPick: (workspace: string) => void }) {
  const workspaces = useStore((s) => s.workspaces);
  if (workspaces.length < 2) return null;
  return (
    <label className="mb-2 block border-b border-border-subtle px-2 pt-1 pb-3">
      <span className={cn(heading, "mb-1.5 block")}>Workspace</span>
      <select
        value={of}
        onChange={(e) => onPick(e.target.value)}
        className="h-7 w-full min-w-0 rounded-md border border-border bg-bg px-1.5 text-[12px] text-fg"
      >
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
    </label>
  );
}

const heading = "text-[11px] font-semibold tracking-wide text-fg-faint uppercase select-none";
const note = "mt-1.5 max-w-[60ch] text-[12px] leading-[18px] text-fg-subtle";

function General({ of }: { of: string }) {
  const settings = useStore((s) => settingsIn(s, of));
  const load = useStore((s) => s.loadSettings);
  useEffect(() => void (of !== useStore.getState().workspace && load(of)), [load, of]);
  return settings && <AgentSettings of={of} settings={settings} />;
}

function AgentSettings({ of, settings }: { of: string; settings: WorkspaceSettings }) {
  const setRunLimit = useStore((s) => s.setRunLimit);
  const setRunExpiry = useStore((s) => s.setRunExpiry);
  return (
    <section>
      <h3 className={heading}>Agents</h3>
      <ScheduledAgent of={of} agent={settings.agent} />
      <label className="mt-5 flex items-center gap-1.5 text-[13px] text-fg-muted">
        At most
        <NumberField label="Open runs at most" value={settings.runLimit} min={1} max={100} step={1} onSave={(n) => void setRunLimit(of, n)} />
        open runs
      </label>
      <p className={note}>A run is open while it's in progress and until you've reviewed it. Agents get nothing from the queue while this many are open, so that they don't do more than you can look at. Routines on a schedule run anyway, and theirs don't count.</p>
      <label className="mt-4 flex items-center gap-1.5 text-[13px] text-fg-muted">
        Runs expire after
        <NumberField label="Hours until a run expires" value={settings.runExpiryMinutes / 60} min={0.5} max={168} step={0.5} onSave={(h) => void setRunExpiry(of, Math.round(h * 60))} />
        hours
      </label>
      <p className={note}>A run that isn't handed in within {expiryText(settings.runExpiryMinutes)} is given up on, and its routine is due again. The agent can still hand it in.</p>
    </section>
  );
}

/** The agent that does tasks by itself, and how often, or the way to connect one. */
function ScheduledAgent({ of, agent }: { of: string; agent: WorkspaceSettings["agent"] }) {
  const set = useStore((s) => s.set);
  const forget = useStore((s) => s.forgetAgent);
  const workspace = useStore((s) => s.workspaces.find((w) => w.id === of)!);
  if (!agent)
    return (
      <div className="mt-3 flex items-center gap-3">
        <span className="text-[13px] text-fg-muted">No agent does routines by itself</span>
        <ConnectAgentButton of={of} className="ml-auto" />
      </div>
    );
  return (
    <>
      <div className="mt-3 flex items-center gap-2">
        <span className="mr-auto flex items-center gap-1.5 text-[13px] text-fg-muted">
          <span className="size-1.5 rounded-full bg-add" />
          An agent looks for a routine {agent.pace}
        </span>
        <Button variant="outline" onClick={() => set({ connectOpen: of })}>
          Change
        </Button>
        <Button onClick={() => void forget(of)}>Disconnect</Button>
      </div>
      <p className={note}>To stop it, delete the scheduled task {scheduleName(workspace)} in Claude, then disconnect it here. Disconnecting alone doesn't stop it.</p>
    </>
  );
}

/** One of a few, in a row of its own. Those below each other line up. */
function Choice({ label, value, disabled, onChange, children }: { label: string; value: string; disabled: boolean; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-fg-muted">
      <span className="w-34 shrink-0">{label}</span>
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-7 max-w-64 min-w-0 rounded-md border border-border bg-bg px-1.5 text-[12px] text-fg-muted">
        {children}
      </select>
    </label>
  );
}

function Integrations({ of }: { of: string }) {
  const linear = useStore((s) => linearIn(s, of));
  const waiting = useStore((s) => s.linearWaiting === of);
  const load = useStore((s) => s.loadLinear);
  const connect = useStore((s) => s.connectLinear);
  const login = useStore((s) => s.loginLinear);
  const cancel = useStore((s) => s.cancelLinearLogin);
  const disconnect = useStore((s) => s.disconnectLinear);
  const setTeam = useStore((s) => s.setLinearTeam);
  const setStatus = useStore((s) => s.setLinearStatus);
  const setPriority = useStore((s) => s.setLinearPriority);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void load(of), [load, of]);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setKey("");
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void attempt(() => connect(of, key));
  };

  let body;
  if (!linear) body = <p className="text-[12px] text-fg-subtle">Asking Linear…</p>;
  else if ("locked" in linear) body = <KeychainNotice of={of} disconnect />;
  else if ("error" in linear)
    body = (
      <>
        <p role="alert" className="text-[12px] break-words text-del">
          {linear.error}
        </p>
        <div className="mt-2 flex gap-2">
          <Button variant="outline" disabled={busy} onClick={() => void attempt(() => load(of))}>
            Try again
          </Button>
          <Button disabled={busy} onClick={() => void attempt(() => disconnect(of))}>
            Disconnect
          </Button>
        </div>
      </>
    );
  else if (linear.teams)
    body = (
      <>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-[12px] text-fg-muted">
            <span className="size-1.5 rounded-full bg-add" />
            Connected to {linear.workspace} {linear.via === "login" ? "with your Linear login" : "with an API key"}
          </span>
          <Button className="ml-auto" disabled={busy} onClick={() => void attempt(() => disconnect(of))}>
            Disconnect
          </Button>
        </div>
        {linear.teams.length ? (
          <div className="mt-4 flex flex-col gap-2">
            <Choice label="Tickets go to" value={linear.team ?? ""} disabled={busy} onChange={(id) => void attempt(() => setTeam(of, id))}>
              {!linear.team && (
                <option value="" disabled>
                  Pick a team
                </option>
              )}
              {linear.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Choice>
            {linear.team && (
              <>
                <Choice label="New tickets start in" value={linear.status?.id ?? ""} disabled={busy} onChange={(id) => void attempt(() => setStatus(of, linear.statuses.find((s) => s.id === id) ?? null))}>
                  <option value="">Linear's default</option>
                  {linear.status && !linear.statuses.some((s) => s.id === linear.status!.id) && (
                    <option value={linear.status.id} disabled>
                      {linear.status.name} (not in Linear anymore)
                    </option>
                  )}
                  {linear.statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Choice>
                <Choice label="Their priority is" value={String(linear.priority ?? "")} disabled={busy} onChange={(p) => void attempt(() => setPriority(of, p === "" ? null : (Number(p) as Priority)))}>
                  <option value="">The same as the task's</option>
                  {priorities.map(([priority, label]) => (
                    <option key={priority} value={priority}>
                      {label}
                    </option>
                  ))}
                </Choice>
              </>
            )}
          </div>
        ) : (
          <p className="mt-4 text-[12px] text-fg-subtle">Roshi can't see any team in {linear.workspace}, so it can't create tickets there.</p>
        )}
        <p className={note}>Tasks can have this team's labels and those of the whole Linear workspace, and their tickets get the same. To use another Linear workspace, disconnect and connect again.</p>
      </>
    );
  else
    body = (
      <>
        {waiting ? (
          <div className="flex h-7 items-center gap-3">
            <span className="text-[12px] text-fg-muted">Waiting for you to let Roshi in, in your browser…</span>
            <Button onClick={cancel}>Cancel</Button>
          </div>
        ) : (
          <Button variant="outline" disabled={busy} onClick={() => void attempt(() => login(of))}>
            Connect Linear
          </Button>
        )}
        <p className={note}>Opens Linear in your browser, where you let Roshi in. Roshi stays connected as long as it's used at least once every 30 days.</p>

        <form onSubmit={submit} className="mt-5">
          <div className="mb-1.5 text-[12px] text-fg-muted">Or use an API key</div>
          <div className="flex gap-2">
            <input
              type="password"
              autoComplete="off"
              aria-label="Linear API key"
              placeholder="Linear API key"
              value={key}
              disabled={waiting}
              onChange={(e) => setKey(e.target.value)}
              className="selectable h-7 min-w-0 flex-1 rounded-md border border-border bg-bg-inset px-2 text-[12px] text-fg outline-none placeholder:text-fg-faint focus:border-accent disabled:opacity-50"
            />
            <Button type="submit" variant="outline" disabled={busy || waiting || !key.trim()}>
              {busy && key ? "Checking…" : "Use API key"}
            </Button>
          </div>
          <p className={note}>Create a personal API key in Linear's settings, under Security & access. It keeps working until you delete it there.</p>
        </form>
      </>
    );

  return (
    <section>
      <h3 className={heading}>Linear</h3>
      <p className={cn(note, "mb-3")}>Turns this workspace's tasks into Linear tickets. Your other workspaces have their own connection, or none. Roshi keeps your login or API key in your keychain, and uses only one of them.</p>
      {body}
      {error && (
        <p role="alert" className="mt-2 text-[12px] break-words text-del">
          {error}
        </p>
      )}
    </section>
  );
}

/** A number written in place, kept when it's left or Enter is pressed, if it's one that can be. */
function NumberField({ label, value, min, max, step, onSave }: { label: string; value: number; min: number; max: number; step: number; onSave: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    const n = Number(text);
    if (text.trim() === "" || !Number.isFinite(n) || n < min || n > max) return setText(String(value));
    if (n !== value) onSave(n);
  };
  return (
    <input
      type="number"
      aria-label={label}
      value={text}
      min={min}
      max={max}
      step={step}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => save()}
      onKeyDown={(e) => e.key === "Enter" && save(e)}
      className="tabular h-7 w-14 rounded-md border border-border bg-bg-inset px-1.5 text-right text-[12px] text-fg outline-none focus:border-accent"
    />
  );
}
