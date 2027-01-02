import { ChevronRight } from "lucide-react";
import { cn } from "../lib/utils";
import { focusedSpace, useStore } from "../store";
import { ConnectAgentButton } from "./ConnectAgent";

/** Where you are on the board, and what connects an agent to it. */
export function TopBar() {
  const space = useStore((s) => s.spaces.find((sp) => sp.id === focusedSpace(s)));
  const focusBoard = useStore((s) => s.focusBoard);
  const focusSpace = useStore((s) => s.focusSpace);

  return (
    <header data-tauri-drag-region className="flex h-13 shrink-0 items-center gap-3 border-b border-border-subtle bg-bg pr-5 pl-4">
      <nav className="flex min-w-0 items-center gap-1 text-[13px]">
        <button type="button" onClick={focusBoard} className={cn("rounded-md px-1.5 py-0.5 font-semibold hover:bg-bg-hover", space ? "text-fg-subtle" : "text-fg")}>
          Board
        </button>
        {space && (
          <>
            <ChevronRight className="size-3.5 shrink-0 text-fg-faint" />
            <button type="button" onClick={() => focusSpace(space.id)} className="truncate rounded-md px-1.5 py-0.5 font-semibold text-fg hover:bg-bg-hover">
              {space.name}
            </button>
          </>
        )}
      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">
        <ConnectAgentButton />
      </div>
    </header>
  );
}
