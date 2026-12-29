import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronsUpDown, Pencil, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { scheduleName } from "../lib/agent";
import { cn, plural } from "../lib/utils";
import { useStore } from "../store";
import { DeleteItem, MenuLine } from "./LookMenu";
import { Button, Tooltip, TooltipLine } from "./ui";

const item = "flex h-7 w-full items-center gap-2 rounded px-1.5 text-left hover:bg-bg-hover hover:text-fg";

/** Which workspace is open, and the way to the others. Everything else in the window is that workspace's. */
export function WorkspaceMenu() {
  const s = useStore();
  const [naming, setNaming] = useState<"new" | "rename" | null>(null);
  const open = s.workspacesOpen;
  const here = s.workspaces.find((w) => w.id === s.workspace);
  if (!here) return null;
  const setOpen = (next: boolean) => {
    setNaming(null);
    s.set({ workspacesOpen: next });
  };
  const elsewhere = s.workspaces.reduce((n, w) => n + (w.id === here.id ? 0 : w.toReview), 0);
  const all = [plural(s.spaces.length, "topic"), plural(s.tasks.length, "routine"), plural(s.runs.length, "run"), plural(s.actionItems.length, "task")];
  const warning = `This deletes the workspace for good, with ${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}, and its revisions. To keep a copy, export it first under File, Revisions.${
    s.settings.agent ? ` Also delete the scheduled task ${scheduleName(here)} in Claude.` : ""
  }`;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <div className="px-2.5 pb-2">
        <Tooltip side="right" label={<TooltipLine shortcut="W">{elsewhere ? `${plural(elsewhere, "run")} to review in other workspaces` : "Workspaces"}</TooltipLine>}>
          <Popover.Trigger
            aria-label={`Workspace: ${here.name}`}
            className="flex h-9 w-full items-center gap-2.5 rounded-lg border border-border-subtle px-2.5 text-left text-[13.5px] font-semibold text-fg outline-none hover:bg-bg-hover focus-visible:border-accent data-[state=open]:bg-bg-hover"
          >
            <span className="min-w-0 flex-1 truncate">{here.name}</span>
            {elsewhere > 0 && <span className="size-1.5 shrink-0 rounded-full bg-accent" />}
            <ChevronsUpDown className="size-3.5 shrink-0 text-fg-subtle" />
          </Popover.Trigger>
        </Tooltip>
      </div>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          // The dialog that asks before deleting has the focus by then.
          onCloseAutoFocus={(e) => useStore.getState().deleting && e.preventDefault()}
          className="z-50 w-[252px] rounded-md border border-border bg-bg-raised p-1.5 text-[12.5px] text-fg-muted shadow-lg shadow-black/20 outline-none"
        >
          {naming ? (
            <NameForm
              key={naming}
              name={naming === "rename" ? here.name : ""}
              action={naming === "rename" ? "Rename" : "Create"}
              onCancel={() => setNaming(null)}
              onSave={(name) => {
                setOpen(false);
                void (naming === "rename" ? s.renameWorkspace(here.id, name) : s.createWorkspace(name));
              }}
            />
          ) : (
            <>
              <h3 className="px-1.5 pt-0.5 pb-1.5 text-[11px] font-medium text-fg-faint">Workspaces</h3>
              <div className="max-h-72 overflow-y-auto">
                {s.workspaces.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    aria-current={w.id === here.id}
                    onClick={() => {
                      setOpen(false);
                      void s.openWorkspace(w.id);
                    }}
                    className={cn(item, w.id === here.id && "text-fg")}
                  >
                    <Check className={cn("size-3.5 shrink-0 text-accent", w.id !== here.id && "invisible")} />
                    <span className="min-w-0 flex-1 truncate">{w.name}</span>
                    {w.toReview > 0 && <span className="tabular shrink-0 text-[11.5px] text-fg-subtle">{w.toReview} to review</span>}
                  </button>
                ))}
              </div>
              <MenuLine />
              <button type="button" className={item} onClick={() => setNaming("new")}>
                <Plus className="size-3.5 text-fg-subtle" /> New workspace
              </button>
              <button type="button" className={item} onClick={() => setNaming("rename")}>
                <Pencil className="size-3.5 text-fg-subtle" /> Rename this workspace
              </button>
              {s.workspaces.length > 1 && (
                <DeleteItem
                  label="Delete this workspace"
                  title={`Delete “${here.name}”?`}
                  warning={warning}
                  close={() => setOpen(false)}
                  onDelete={() => void s.deleteWorkspace(here.id)}
                />
              )}
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function NameForm({ name: before, action, onCancel, onSave }: { name: string; action: string; onCancel: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(before);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) onSave(name.trim());
  };
  return (
    <form onSubmit={submit} className="p-1">
      <input
        autoFocus
        aria-label="Name of the workspace"
        placeholder="Name"
        value={name}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setName(e.target.value)}
        className="selectable h-8 w-full rounded-md border border-border bg-bg-inset px-2 text-[13px] text-fg outline-none placeholder:text-fg-faint focus:border-accent"
      />
      {action === "Create" && <p className="mt-2 text-[12px] leading-[18px] text-fg-subtle">It starts empty, with a board, routines, tasks and limits of its own. Connect an agent to it to have its routines done on a schedule.</p>}
      <div className="mt-2.5 flex justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!name.trim()}>
          {action}
        </Button>
      </div>
    </form>
  );
}
