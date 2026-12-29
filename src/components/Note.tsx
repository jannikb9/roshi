import { Ellipsis } from "lucide-react";
import { memo, useState, type PointerEvent as ReactPointerEvent } from "react";
import { boardPoint, NOTE_MAX_WIDTH, NOTE_MIN_WIDTH, NOTE_WIDTH } from "../lib/layout";
import { movedBy, startMove } from "../lib/move";
import { cn } from "../lib/utils";
import { useStore } from "../store";
import type { Note as NoteType } from "../types";
import { Editable } from "./Editable";
import { BoardMenu, DeleteItem, LookPicker, MenuLine } from "./LookMenu";
import { Markdown } from "./Markdown";

/** Follows the pointer from a press on a note's right edge until it's let go. Esc leaves the note as wide as it was. */
function startResize(press: ReactPointerEvent<HTMLElement>, width: number, show: (width: number | null) => void, save: (width: number) => void) {
  // The note would be moved.
  press.stopPropagation();
  if (press.button !== 0 || press.ctrlKey) return;
  const world = press.currentTarget.closest<HTMLElement>("[data-world]")!;
  const from = boardPoint(world, press.clientX, press.clientY).x;
  const widthAt = (e: PointerEvent) => Math.round(Math.min(NOTE_MAX_WIDTH, Math.max(NOTE_MIN_WIDTH, width + boardPoint(world, e.clientX, e.clientY).x - from)));
  // Keeps the cursor and the clicks to the edge, wherever the pointer goes.
  press.currentTarget.setPointerCapture(press.pointerId);
  const listening = new AbortController();
  const on = { signal: listening.signal, capture: true };
  const stop = () => {
    listening.abort();
    show(null);
  };
  const mine = (then: (e: PointerEvent) => void) => (e: PointerEvent) => {
    if (e.pointerId === press.pointerId) then(e);
  };
  window.addEventListener("pointermove", mine((e) => show(widthAt(e))), on);
  window.addEventListener(
    "pointerup",
    mine((e) => {
      const to = widthAt(e);
      if (to !== width) save(to);
      stop();
    }),
    on,
  );
  window.addEventListener("pointercancel", mine(stop), on);
  window.addEventListener(
    "keydown",
    (e) => {
      // Nothing else on the board takes keys meanwhile.
      e.stopImmediatePropagation();
      if (e.key === "Escape") stop();
    },
    on,
  );
}

/** A note anywhere on the board, over what's there. Clicking it writes in it, dragging it moves it, dragging its right edge makes it wider. One left empty is gone. */
export const Note = memo(function Note({ note, push }: { note: NoteType; push: number }) {
  const edit = useStore((s) => s.edit);
  const update = useStore((s) => s.updateNote);
  const remove = useStore((s) => s.deleteNote);
  const editing = useStore((s) => s.editing?.type === "note" && s.editing.id === note.id);
  const moving = useStore((s) => (s.moving?.notes.includes(note.id) ? s.moving : null));
  /** How wide it is while its edge is dragged. */
  const [resizing, setResizing] = useState<number | null>(null);
  const text = "text-[13px] leading-[19px] text-fg";

  const done = () => {
    edit(null);
    // As it is now, with what was just written.
    if (!useStore.getState().notes.find((n) => n.id === note.id)?.text) void remove(note.id);
  };
  const focused = editing || resizing !== null;
  return (
    <div
      data-note={note.id}
      data-card
      data-look={note.color}
      onPointerDown={(e) => startMove(e, { note: note.id })}
      className={cn(
        "group/note absolute rounded-xl border bg-[color-mix(in_srgb,var(--look)_16%,var(--bg-raised))] shadow-md shadow-black/20",
        focused ? "border-look-focus" : "border-look-border",
        moving || resizing !== null ? "z-30" : "z-10",
      )}
      style={{ left: note.x, top: note.y + push, width: resizing ?? note.width, ...movedBy(moving) }}
    >
      {/* Over the border it hangs from, which makes the two one outline. */}
      <svg aria-hidden width="15" height="11" className={cn("pointer-events-none absolute top-full left-4.5 overflow-visible fill-[color-mix(in_srgb,var(--look)_16%,var(--bg-raised))]", focused ? "stroke-look-focus" : "stroke-look-border")}>
        <path d="M.5 0V10L14 0" strokeLinejoin="round" />
      </svg>
      {editing ? (
        <div className="flex px-3.5 py-2.5">
          <Editable label="Note" value={note.text} multiline placeholder="Write a note" focus onSave={(text) => void update(note.id, { text })} onDone={done} className={cn(text, "min-w-0 flex-1")} />
        </div>
      ) : (
        <>
          <button type="button" title="Click to write, drag to move" onClick={() => edit({ type: "note", id: note.id })} className="block min-h-10 w-full rounded-xl px-3.5 py-2.5 text-left">
            {note.text ? <Markdown text={note.text} className={text} /> : <span className={cn(text, "text-fg-faint!")}>Write a note</span>}
          </button>
          <BoardMenu
            label="Color of the note, and more"
            trigger={<Ellipsis className="size-3.5" />}
            className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md bg-bg-raised text-fg-subtle opacity-0 group-hover/note:opacity-100 hover:bg-bg-hover hover:text-fg focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            {(close) => (
              <>
                <LookPicker color={note.color} onChange={(look) => void update(note.id, look)} />
                <MenuLine />
                <DeleteItem label="Delete note" title="Delete this note?" close={close} warning="This can't be undone." onDelete={() => void remove(note.id)} />
              </>
            )}
          </BoardMenu>
        </>
      )}
      <div
        title="Drag to change the width, double-click to reset it"
        onPointerDown={(e) => startResize(e, note.width, setResizing, (width) => void update(note.id, { width }))}
        // What's being written stays open.
        onMouseDown={(e) => e.preventDefault()}
        onDoubleClick={() => note.width !== NOTE_WIDTH && void update(note.id, { width: NOTE_WIDTH })}
        className="group/edge absolute inset-y-0 -right-1.5 grid w-2.5 cursor-ew-resize touch-none place-items-center"
      >
        <span className={cn("h-4.5 w-1 rounded-full bg-look opacity-0 transition-opacity group-hover/note:opacity-50 group-hover/edge:opacity-100", resizing !== null && "opacity-100!")} />
      </div>
    </div>
  );
});
