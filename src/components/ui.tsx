/** Piccolo's small controls, unchanged where they exist there. */
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { ChartColumn, Check, Layers, MonitorPlay, MousePointerClick } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/utils";
import type { Runner, Source } from "../types";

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

export function Button({ variant = "ghost", className, ...props }: ComponentProps<"button"> & { variant?: "primary" | "ghost" | "outline" }) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-50",
        variant === "primary" && "bg-primary text-primary-fg shadow-sm shadow-black/20 hover:bg-primary-hover",
        variant === "ghost" && "text-fg-muted hover:bg-bg-hover hover:text-fg",
        variant === "outline" && "border border-border text-fg-muted hover:border-border-strong hover:bg-bg-hover hover:text-fg",
        className,
      )}
      {...props}
    />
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

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="grid h-5 min-w-5 place-items-center rounded-[5px] border border-border bg-bg-raised px-1 font-sans text-[11px] font-medium text-fg-muted">
      {children}
    </kbd>
  );
}

const sourceIcons = { recordings: MonitorPlay, analytics: ChartColumn, product: MousePointerClick } as const;

/** A group's icon: its source's in the sample data, else a plain one. */
export function SourceIcon({ source, className }: { source?: Source; className?: string }) {
  const Icon = source ? sourceIcons[source] : Layers;
  return <Icon className={cn("size-3.5 shrink-0", className)} />;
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
