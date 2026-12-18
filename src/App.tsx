import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { useEffect } from "react";
import { AgentLog } from "./components/AgentLog";
import { Board } from "./components/Board";
import { EditDialog, ShortcutsDialog } from "./components/Dialogs";
import { Inspector } from "./components/Inspector";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { focusedSpace, hasAgents, spaceToGroup, useStore } from "./store";

/** How often the sample agents make progress. */
const TICK_MS = 2000;

export default function App() {
  useEffect(() => void useStore.getState().load(), []);
  useAgents();
  useShortcuts();
  const logOpen = useStore((s) => s.logOpen);
  const item = useStore((s) => (s.focus.type === "item" ? s.items.find((i) => i.id === (s.focus as { id: string }).id) : undefined));
  return (
    <TooltipPrimitive.Provider delayDuration={500} skipDelayDuration={200}>
      <div className="flex h-full">
        <Sidebar />
        <main className="flex min-w-0 flex-1 flex-col">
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
        </main>
      </div>
      <ShortcutsDialog />
      <EditDialog />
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

/** Single keys, as in Piccolo: none while typing or with a dialog open. */
function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (e.metaKey || e.ctrlKey || e.altKey || s.shortcutsOpen || s.editing) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) {
        if (e.key === "Escape") e.target.blur();
        return;
      }
      const focused = s.focus.type === "item" ? s.focus.id : null;
      const toggle = (kind: "problem" | "finding") => s.set({ filter: s.filter === kind ? "all" : kind });
      const actions: Record<string, () => void> = {
        j: () => s.stepItem(1),
        k: () => s.stepItem(-1),
        n: s.nextUnread,
        "]": () => s.stepSpace(1),
        "[": () => s.stepSpace(-1),
        "0": s.focusBoard,
        escape: s.stepOut,
        e: () => focused && s.settle(focused, "resolved"),
        d: () => focused && s.settle(focused, "dismissed"),
        p: () => toggle("problem"),
        f: () => toggle("finding"),
        r: () => s.set({ showResolved: !s.showResolved }),
        l: () => hasAgents && s.set({ logOpen: !s.logOpen }),
        t: () => s.edit({ type: "task", spaceId: focusedSpace(s) ?? undefined }),
        g: () => {
          const spaceId = spaceToGroup(s);
          if (spaceId) s.edit({ type: "area", spaceId });
        },
        s: () => s.edit({ type: "space" }),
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
