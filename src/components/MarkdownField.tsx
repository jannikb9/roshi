import { history, historyKeymap, standardKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderOf } from "@codemirror/view";
import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from "react";
import { liveMarkdown } from "../lib/liveMarkdown";
import { cn } from "../lib/utils";

/**
 * A field for Markdown, which shows formatted as you write it (see `liveMarkdown`). It's as tall as its
 * text unless `className` says otherwise, and starts with `value`: later ones aren't taken over.
 */
export function MarkdownField({
  label,
  value,
  placeholder,
  focus,
  editing,
  onChange,
  onSubmit,
  onCancel,
  onLeave,
  className,
}: {
  label: string;
  value: string;
  placeholder?: string;
  /** Takes the keys as it appears, with the cursor after the text. */
  focus?: boolean;
  /** Whether Esc is for the field rather than for the dialog it's in, given the text. */
  editing?: (text: string) => boolean;
  onChange: (text: string) => void;
  /** ⌘Return. */
  onSubmit: () => void;
  /** Esc. */
  onCancel: () => void;
  /** Something else has the focus now, or nothing has. Not when it's the window that was left. */
  onLeave?: (to: Element | null) => void;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // The editor is created once, and calls the latest of these.
  const props = useRef({ editing, onChange, onSubmit });
  props.current = { editing, onChange, onSubmit };

  useLayoutEffect(() => {
    const submit = () => {
      props.current.onSubmit();
      return true;
    };
    const editor = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: value,
        selection: { anchor: focus ? value.length : 0 },
        extensions: [
          keymap.of([{ key: "Mod-Enter", run: submit }]),
          liveMarkdown,
          history(),
          keymap.of([...historyKeymap, ...standardKeymap]),
          EditorView.lineWrapping,
          placeholder ? placeholderOf(placeholder) : [],
          EditorView.contentAttributes.of((v) => ({
            "aria-label": label,
            spellcheck: "true",
            ...(props.current.editing?.(v.state.doc.toString()) && { "data-editing": "true" }),
          })),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) props.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    // `focus` keeps the board where it is: it flies there itself if it has to.
    if (focus) editor.focus();
    return () => {
      // Taking it away isn't leaving it.
      view.current = null;
      editor.destroy();
    };
    // Only as it appears.
  }, []);

  const onBlur = (e: FocusEvent) => {
    const content = view.current?.contentDOM;
    // Still the active one: it's the window that was left, and writing goes on after.
    if (content && e.target === content && document.activeElement !== content) onLeave?.(e.relatedTarget);
  };
  // Here rather than with the editor's own keys, which it passes over if a dialog has seen them first.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.nativeEvent.isComposing) onCancel();
  };
  return <div ref={box} data-card onBlur={onBlur} onKeyDown={onKeyDown} className={cn("markdown-field selectable grid grid-cols-1", className)} />;
}
