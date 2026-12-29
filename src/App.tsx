import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { ActionItems } from "./components/ActionItems";
import { AgentLog } from "./components/AgentLog";
import { Board } from "./components/Board";
import { ConnectAgentDialog } from "./components/ConnectAgent";
import { AgentPromptDialog, DeleteDialog, ShortcutsDialog } from "./components/Dialogs";
import { DueTasks } from "./components/DueTasks";
import { Inspector } from "./components/Inspector";
import { Revisions } from "./components/Revisions";
import { RunHistory } from "./components/RunHistory";
import { ScheduleDialog } from "./components/Schedule";
import { Settings } from "./components/Settings";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { UpdateDialog } from "./components/UpdateDialog";
import { isTauri } from "./lib/api";
import { hasAgents, useStore } from "./store";

/** How often the sample agents make progress. */
const TICK_MS = 2000;

export default function App() {
  useEffect(() => void useStore.getState().load(), []);
  useAgents();
  useAgentChanges();
  useDue();
  useShortcuts();
  const view = useStore((s) => s.view);
  const workspace = useStore((s) => s.workspace);
  const switching = useStore((s) => s.switching);
  const logOpen = useStore((s) => s.logOpen);
  const item = useStore((s) => (s.focus.type === "item" ? s.items.find((i) => i.id === (s.focus as { id: string }).id) : undefined));
  return (
    <TooltipPrimitive.Provider delayDuration={500} skipDelayDuration={200}>
      {/* Another workspace starts afresh: its problem spaces can have the same ids. */}
      <div key={workspace} inert={switching} className="flex h-full">
        <Sidebar />
        <main className="relative flex min-w-0 flex-1 flex-col">
          {/* It stays there under the other views, so that it's still where you left it. */}
          <div inert={view !== "board"} className="flex min-h-0 flex-1 flex-col">
            <TopBar />
            <div className="flex min-h-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="min-h-0 flex-1">
                  <Board />
                </div>
                {logOpen && <AgentLog />}
              </div>
              {item && <Inspector item={item} />}
            </div>
          </div>
          {view !== "board" && <div className="absolute inset-0 z-10 flex flex-col bg-bg">{view === "due" ? <DueTasks /> : <ActionItems />}</div>}
        </main>
      </div>
      <ShortcutsDialog />
      <AgentPromptDialog />
      <ScheduleDialog />
      <ConnectAgentDialog />
      <RunHistory />
      <Settings />
      <Revisions />
      <UpdateDialog />
      <DeleteDialog />
    </TooltipPrimitive.Provider>
  );
}

/** Stands in for the agents in the browser's sample. */
function useAgents() {
  useEffect(() => {
    if (!hasAgents) return;
    const timer = setInterval(() => useStore.getState().tick(), TICK_MS);
    return () => clearInterval(timer);
  }, []);
}

/** Keeps what's due up to date: the sidebar and the cards on the board tell it too. */
function useDue() {
  const load = useStore((s) => s.loadDue);
  const tasks = useStore((s) => s.tasks);
  const runs = useStore((s) => s.runs);
  const actionItems = useStore((s) => s.actionItems);
  useEffect(() => void load(), [load, tasks, runs, actionItems]);
  // Smart order changes as tasks wait, and runs expire.
  useEffect(() => {
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);
}

/** Goes to the next or previous of what the view lists. */
function stepRow(by: 1 | -1) {
  const rows = [...document.querySelectorAll<HTMLElement>("[data-row]")];
  const at = rows.findIndex((row) => row.getAttribute("aria-current") === "true");
  const next = rows[at + by];
  next?.click();
  next?.scrollIntoView({ block: "nearest" });
}

/** Shows what agents start and hand in with `roshi` while the app is open. */
function useAgentChanges() {
  useEffect(() => {
    if (!isTauri) return;
    const stops = [listen<number>("board-changed", ({ payload }) => {
        const s = useStore.getState();
        const of = String(payload);
        if (of === s.workspace) void s.refreshRuns();
        else if (s.otherSettings[of]) void s.loadSettings(of);
        void s.loadWorkspaces();
      }), listen("open-settings", openSettings), listen("open-save", () => openRevisions("save")), listen("open-revisions", () => openRevisions("list"))];
    return () => stops.forEach((stop) => void stop.then((unlisten) => unlisten()));
  }, []);
}

/** In place of any other dialog, unless an agent prompt is being written or a schedule picked. */
function openSettings() {
  const s = useStore.getState();
  if (s.promptOf || s.scheduleOf || s.revisions || s.updateOpen || s.deleting || s.switching) return;
  s.set({ workspacesOpen: false, settingsOf: s.settingsOf ?? "general", shortcutsOpen: false, connectOpen: null, history: null });
}

/** As `openSettings`. One that's open already stays: it may be asking or at work. */
function openRevisions(which: "save" | "list") {
  const s = useStore.getState();
  if (s.promptOf || s.scheduleOf || s.revisions || s.updateOpen || s.deleting || s.switching) return;
  s.set({ workspacesOpen: false, revisions: which, settingsOf: null, shortcutsOpen: false, connectOpen: null, history: null });
}

/** Single keys, as in Piccolo: none while typing or with a dialog open, and none that something open has taken. */
function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = useStore.getState();
      // In the app the menu has ⌘, and this never sees it.
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        return openSettings();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        return openRevisions(e.shiftKey ? "list" : "save");
      }
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || s.switching || s.shortcutsOpen || s.connectOpen || s.promptOf || s.scheduleOf || s.history || s.settingsOf || s.revisions || s.updateOpen || s.deleting) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) {
        if (e.key === "Escape") e.target.blur();
        return;
      }
      const focused = s.focus.type === "item" ? s.focus.id : null;
      const toggle = (kind: "problem" | "finding") => s.set({ filter: s.filter === kind ? "all" : kind });
      // What only the board has.
      const board: Record<string, () => void> = {
        j: () => s.stepItem(1),
        k: () => s.stepItem(-1),
        n: s.nextUnread,
        e: () => focused && s.settle(focused, "resolved"),
        d: () => focused && s.settle(focused, "dismissed"),
        p: () => toggle("problem"),
        f: () => toggle("finding"),
        v: () => s.set({ showResolved: !s.showResolved }),
        l: () => hasAgents && s.set({ logOpen: !s.logOpen }),
      };
      const list: typeof board = {
        j: () => stepRow(1),
        k: () => stepRow(-1),
        // The queue takes it back if what's open isn't a report.
        f: () => s.view === "due" && s.set({ reading: !s.reading }),
      };
      const actions: typeof board = {
        ...(s.view === "board" ? board : list),
        "]": () => s.stepSpace(1),
        "[": () => s.stepSpace(-1),
        "0": s.focusBoard,
        escape: s.stepOut,
        b: s.showBoard,
        q: () => s.showDue(),
        t: () => s.showActions(),
        h: () => s.set({ history: { taskId: null } }),
        r: () => void s.createTask(),
        g: () => void s.createArea(),
        s: () => void s.createSpace(),
        w: () => s.set({ workspacesOpen: !s.workspacesOpen }),
        "?": () => s.set({ shortcutsOpen: true }),
      };
      const key = e.key.toLowerCase();
      const space = /^[1-9]$/.test(key) ? s.spaces[Number(key) - 1] : undefined;
      const action = space ? () => s.focusSpace(space.id) : actions[key];
      if (!action) return;
      e.preventDefault();
      if (!e.repeat || key === "j" || key === "k") action();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
