import * as Popover from "@radix-ui/react-popover";
import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { colors, iconNames, icons, type Color, type IconName } from "../looks";
import { cn } from "../lib/utils";
import { useStore } from "../store";

/** A menu on the board. It stays with what opened it while the board moves. */
export function BoardMenu({ label, trigger, className, children }: { label: string; trigger: ReactNode; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger data-card aria-label={label} title={label} className={className}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          data-controls
          align="start"
          sideOffset={6}
          updatePositionStrategy="always"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="z-50 w-52 rounded-lg border border-border bg-bg-raised p-1.5 text-[12.5px] text-fg-muted shadow-lg shadow-black/20 outline-none"
        >
          {children(() => setOpen(false))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export const MenuLine = () => <div className="my-1.5 border-t border-border-subtle" />;

/** Deletes at once if nothing is lost with it, else once a dialog has said what is. `close` closes the menu it's in. */
export function DeleteItem({ label, title, warning, close, onDelete }: { label: string; title: string; warning?: string; close?: () => void; onDelete: () => void }) {
  const set = useStore((s) => s.set);
  return (
    <button
      type="button"
      onClick={() => {
        close?.();
        if (warning) set({ deleting: { title, text: warning, onDelete } });
        else onDelete();
      }}
      className="flex h-7 w-full items-center gap-2 rounded px-1.5 text-left text-del hover:bg-bg-hover"
    >
      <Trash2 className="size-3.5" />
      {label}
    </button>
  );
}

/** Picks a color, and an icon where there is one. Each icon is shown in the color it would have. */
export function LookPicker({ color, icon, onChange }: { color: Color; icon?: IconName; onChange: (look: { color?: Color; icon?: IconName }) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div role="radiogroup" aria-label="Color" className="flex justify-between">
        {colors.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={c === color} aria-label={c} title={c} data-look={c} onClick={() => onChange({ color: c })} className="grid size-7 place-items-center rounded-md hover:bg-bg-hover">
            <span className={cn("size-4 rounded-full bg-look ring-offset-2 ring-offset-bg-raised", c === color && "ring-2 ring-look")} />
          </button>
        ))}
      </div>
      {icon && (
        <div role="radiogroup" aria-label="Icon" data-look={color} className="grid grid-cols-4 gap-1">
          {iconNames.map((name) => {
            const Icon = icons[name];
            return (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={name === icon}
                aria-label={name}
                title={name}
                onClick={() => onChange({ icon: name })}
                className={cn("grid h-7 place-items-center rounded-md", name === icon ? "bg-look-soft text-look" : "text-fg-subtle hover:bg-bg-hover hover:text-fg")}
              >
                <Icon className="size-4" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
