import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/utils";

/**
 * Text being written in place, in the type it's shown in: `className` is the shown text's. It saves
 * when it's left, with Return (⌘Return where Return starts a line) or by clicking elsewhere. Esc
 * leaves it as it was. Without `multiline` it's a name, which can't be empty.
 *
 * Inside a `data-editor`, moving on to another of its fields isn't leaving it.
 */
export function Editable({
  label,
  value,
  multiline,
  placeholder,
  focus,
  fresh,
  onSave,
  onDone,
  className,
}: {
  label: string;
  value: string;
  multiline?: boolean;
  placeholder?: string;
  /** Takes the keys as it appears, `fresh` with all of its text selected. */
  focus?: boolean;
  fresh?: boolean;
  onSave: (text: string) => void;
  onDone: () => void;
  className?: string;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(value);
  const dropped = useRef(false);

  useEffect(() => {
    if (!focus) return;
    const el = field.current!;
    // The board flies there itself if it has to.
    el.focus({ preventScroll: true });
    if (fresh) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
    // Only as it appears.
  }, []);

  const save = () => {
    const next = multiline ? text.trim() : text.replace(/\s+/g, " ").trim();
    if (next !== value && (multiline || next)) onSave(next);
  };
  return (
    <textarea
      ref={field}
      data-editing={focus || undefined}
      data-card
      rows={1}
      aria-label={label}
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => {
        if (dropped.current) return;
        save();
        // Still the active one: it's the window that was left, and writing goes on after.
        if (document.activeElement === e.currentTarget) return;
        if (e.relatedTarget && e.currentTarget.closest("[data-editor]")?.contains(e.relatedTarget)) return;
        onDone();
      }}
      onKeyDown={(e) => {
        // None of these keys are for the board.
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          dropped.current = true;
          onDone();
        } else if (e.key === "Enter" && (!multiline || e.metaKey)) {
          e.preventDefault();
          dropped.current = true;
          save();
          onDone();
        }
      }}
      className={cn("selectable field-sizing-content resize-none overflow-hidden bg-transparent p-0 outline-none placeholder:text-fg-faint", className)}
    />
  );
}
