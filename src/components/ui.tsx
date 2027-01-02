/** Piccolo's small controls, unchanged where they exist there. */
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Check, ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/utils";
import { icons } from "../looks";
import type { Area, Runner } from "../types";

export function Tooltip({ label, children, side = "bottom" }: { label: ReactNode; children: ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className="z-50 max-w-64 rounded-md border border-border bg-bg-raised px-2 py-1 text-[12px] text-fg-muted shadow-lg shadow-black/20"
        >
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/** A tooltip's first line, with the shortcut that does what it says. */
export function TooltipLine({ children, shortcut }: { children: ReactNode; shortcut: string | null }) {
  return (
    <span className="flex items-center justify-between gap-4">
      <span>{children}</span>
      {shortcut && <kbd className="font-sans text-[11px] text-fg-subtle">{shortcut}</kbd>}
    </span>
  );
}

export function IconButton({ label, shortcut, className, ...props }: ComponentProps<"button"> & { label: string; shortcut?: string }) {
  return (
    <Tooltip label={shortcut ? <TooltipLine shortcut={shortcut}>{label}</TooltipLine> : label}>
      <button
        type="button"
        aria-label={label}
        className={cn(
          "grid place-items-center rounded-md text-fg-subtle transition-colors hover:bg-bg-hover hover:text-fg",
          !/(^|\s)size-/.test(className ?? "") && "size-6",
          "aria-pressed:bg-accent-soft aria-pressed:text-accent",
          className,
        )}
        {...props}
      />
    </Tooltip>
  );
}

export function Button({ variant = "ghost", className, ...props }: ComponentProps<"button"> & { variant?: "primary" | "ghost" | "outline" | "danger" }) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-50",
        variant === "primary" && "bg-primary text-primary-fg shadow-sm shadow-black/20 hover:bg-primary-hover",
        variant === "ghost" && "text-fg-muted hover:bg-bg-hover hover:text-fg",
        variant === "outline" && "border border-border text-fg-muted hover:border-border-strong hover:bg-bg-hover hover:text-fg",
        variant === "danger" && "bg-bad-soft text-del hover:bg-del-gutter",
        className,
      )}
      {...props}
    />
  );
}

/** Picks one of a few. The icon lies over the system's own select, which can't have any. */
export function IconSelect<T extends string>({ label, value, options, icon, onChange }: { label: string; value: T; options: [T, string][]; icon: ReactNode; onChange: (value: T) => void }) {
  return (
    <div className="relative w-fit">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2 grid place-items-center">
        {icon}
      </span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="h-7 appearance-none rounded-md border border-border bg-bg pr-7 pl-7.5 text-[12px] text-fg-muted hover:border-border-strong hover:text-fg"
      >
        {options.map(([option, name]) => (
          <option key={option} value={option}>
            {name}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute inset-y-0 right-2 my-auto size-3.5 text-fg-subtle" />
    </div>
  );
}

export function CheckBox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-3.5 shrink-0 place-items-center rounded-[4px] border transition-colors",
        checked ? "border-accent bg-accent text-accent-fg" : "border-border-strong",
      )}
    >
      {checked && <Check className="size-2.5" strokeWidth={3.5} />}
    </span>
  );
}

/** How a switch looks. What's clicked around it has the `role="switch"`. */
export function Switch({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden className={cn("flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors", checked ? "bg-accent" : "bg-border-strong")}>
      <span className={cn("size-3 rounded-full bg-white shadow-sm shadow-black/20 transition-transform motion-reduce:transition-none", checked && "translate-x-3")} />
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="grid h-5 min-w-5 place-items-center rounded-[5px] border border-border bg-bg-raised px-1 font-sans text-[11px] font-medium text-fg-muted">
      {children}
    </kbd>
  );
}

/** A group's icon, in its color. */
export function GroupIcon({ group, className = "size-3.5" }: { group: Pick<Area, "icon" | "color">; className?: string }) {
  const Icon = icons[group.icon];
  return <Icon data-look={group.color} className={cn("shrink-0 text-look", className)} />;
}

/** Claude's spark, as Piccolo draws agents. */
export function RunnerIcon({ runner, className }: { runner: Runner; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={cn("size-3.5 shrink-0", runner === "claude" ? "text-[#d97757]" : "text-fg-subtle", className)} aria-hidden>
      {[0, 30, 60, 90, 120, 150].map((angle) => (
        <line key={angle} x1="8" y1="1.5" x2="8" y2="14.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" transform={`rotate(${angle} 8 8)`} />
      ))}
    </svg>
  );
}

/** Linear's logo. */
export function LinearIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={cn("size-3.5 shrink-0", className)} aria-hidden>
      <path d="M2.886 4.18A11.982 11.982 0 0 1 11.99 0C18.624 0 24 5.376 24 12.009c0 3.64-1.62 6.903-4.18 9.105L2.887 4.18ZM1.817 5.626l16.556 16.556c-.524.33-1.075.62-1.65.866L.951 7.277c.247-.575.537-1.126.866-1.65ZM.322 9.163l14.515 14.515c-.71.172-1.443.282-2.195.322L0 11.358a12 12 0 0 1 .322-2.195Zm-.17 4.862 9.823 9.824a12.02 12.02 0 0 1-9.824-9.824Z" />
    </svg>
  );
}

export const runnerName: Record<Runner, string> = { claude: "Claude Code", haiku: "Haiku" };

/** Text with `code` spans, as agents write it. */
export function Prose({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 ? (
          <code key={i} className="rounded-[5px] bg-bg-active px-1 py-px font-mono text-[85%]">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}
