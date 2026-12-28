import * as Popover from "@radix-ui/react-popover";
import { Plus, RefreshCw, X } from "lucide-react";
import { useRef, useState } from "react";
import { cn, timeAgo } from "../lib/utils";
import { linearIn, useStore } from "../store";
import type { ActionItem, Label, LinearConnection, TeamLabel } from "../types";
import { Button, CheckBox } from "./ui";

/** Linear, once a team is picked that has the labels. */
function useLabels(): LinearConnection | null {
  return useStore((s) => {
    const linear = linearIn(s, s.workspace);
    return linear && "labels" in linear && linear.team ? linear : null;
  });
}

const Dot = ({ color }: { color: string }) => <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />;

/** What an action item's ticket gets in Linear, and the way to change that until there is one. */
export function Labels({ item }: { item: ActionItem }) {
  const linear = useLabels();
  const save = useStore((s) => s.setActionItemLabels);
  const fixed = item.ticket !== null;
  if (!item.labels.length && (fixed || !linear)) return null;
  return (
    <div role="group" aria-label="Labels" className="mt-2 flex flex-wrap items-center gap-1.5">
      {item.labels.map((label) => {
        // As it's called by now.
        const now = linear?.labels.find((l) => l.id === label.id);
        const gone = !fixed && linear && !now;
        return (
          <span
            key={label.id}
            title={gone ? "Tickets of this team can't have this label anymore" : undefined}
            className={cn("flex h-6 items-center gap-1.5 rounded-full border border-border pl-2 text-[12px] text-fg-muted", fixed ? "pr-2.5" : "pr-1", gone && "border-dashed text-fg-subtle line-through")}
          >
            <Dot color={(now ?? label).color} />
            {(now ?? label).name}
            {!fixed && (
              <button type="button" aria-label={`Take off ${label.name}`} onClick={() => void save(item.id, item.labels.filter((l) => l.id !== label.id))} className="grid size-4 place-items-center rounded-full text-fg-subtle hover:bg-bg-hover hover:text-fg">
                <X className="size-3" />
              </button>
            )}
          </span>
        );
      })}
      {!fixed && linear && <LabelMenu item={item} linear={linear} />}
    </div>
  );
}

function LabelMenu({ item, linear }: { item: ActionItem; linear: LinearConnection }) {
  const save = useStore((s) => s.setActionItemLabels);
  const workspace = useStore((s) => s.workspace);
  const freshen = useStore((s) => s.freshenLinear);
  const load = useStore((s) => s.loadLinear);
  const at = useStore((s) => s.linears[workspace]?.at ?? 0);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // Where the button was among the labels when the menu opened. Each one picked moves the button, and the menu stays.
  const anchor = useRef<{ contextElement: Element; getBoundingClientRect: () => DOMRect }>(null!);
  const hold = () => {
    const row = button.current!.parentElement!;
    const { x, y, width, height } = button.current!.getBoundingClientRect();
    const from = row.getBoundingClientRect();
    anchor.current = {
      // Tells the menu what it scrolls with.
      contextElement: row,
      getBoundingClientRect: () => {
        const now = row.getBoundingClientRect();
        return new DOMRect(now.x + x - from.x, now.y + y - from.y, width, height);
      },
    };
  };
  const words = filter.trim().toLowerCase();
  const listed = linear.labels.filter((l) => `${l.group?.name ?? ""} ${l.name}`.toLowerCase().includes(words));

  const toggle = (label: TeamLabel) => {
    const has = item.labels.some((l) => l.id === label.id);
    const others = item.labels.filter((l) => {
      if (l.id === label.id) return false;
      // Of some groups a ticket can only have one.
      return has || !label.group?.single || linear.labels.find((k) => k.id === l.id)?.group?.id !== label.group.id;
    });
    const picked: Label = { id: label.id, name: label.name, color: label.color };
    void save(item.id, has ? others : [...others, picked]);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(to) => {
        if (to) hold();
        setOpen(to);
        setFilter("");
        if (to) void freshen(workspace);
      }}
    >
      <Popover.Anchor virtualRef={anchor} />
      <Popover.Trigger asChild>
        <Button ref={button} className={cn("h-6 px-2 text-fg-subtle", item.labels.length ? "-ml-1" : "-ml-2")}>
          <Plus className="size-3.5" /> Add label
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={8} className="z-50 flex max-h-80 w-64 flex-col rounded-lg border border-border bg-bg-raised text-[12.5px] text-fg-muted shadow-lg shadow-black/20 outline-none">
          <input
            aria-label="Find a label"
            placeholder="Find a label"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !words || !listed[0]) return;
              toggle(listed[0]);
              setFilter("");
            }}
            className="h-9 shrink-0 border-b border-border-subtle bg-transparent px-3 text-fg outline-none placeholder:text-fg-faint"
          />
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {listed.map((label, i) => {
              const checked = item.labels.some((l) => l.id === label.id);
              return (
                <div key={label.id}>
                  {label.group && label.group.id !== listed[i - 1]?.group?.id && <h3 className="px-1.5 pt-2 pb-1 text-[11px] font-medium text-fg-faint">{label.group.name}</h3>}
                  <button type="button" role="checkbox" aria-checked={checked} onClick={() => toggle(label)} className="flex min-h-7 w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-bg-hover hover:text-fg">
                    <CheckBox checked={checked} />
                    <Dot color={label.color} />
                    <span className="min-w-0 break-words">{label.name}</span>
                  </button>
                </div>
              );
            })}
            {!listed.length && <p className="px-1.5 py-1 text-fg-subtle">{linear.labels.length ? "No label like that" : "This team has no labels in Linear"}</p>}
          </div>
          <div className="flex shrink-0 items-center justify-between border-t border-border-subtle py-1 pr-1 pl-3 text-[11.5px] text-fg-subtle">
            {timeAgo(at) === "now" ? "Up to date" : `From ${timeAgo(at)} ago`}
            <Button
              className="h-6 px-2 text-fg-subtle"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void load(workspace).finally(() => setBusy(false));
              }}
            >
              <RefreshCw className={cn("size-3", busy && "animate-spin")} /> Refresh
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
