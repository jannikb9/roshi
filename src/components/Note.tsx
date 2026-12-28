import { Ellipsis } from "lucide-react";
import { memo } from "react";
import { NOTE_WIDTH } from "../lib/layout";
import { movedBy, startMove } from "../lib/move";
import { cn } from "../lib/utils";
import { useStore } from "../store";
import type { Note as NoteType } from "../types";
import { Editable } from "./Editable";
import { BoardMenu, DeleteItem, LookPicker, MenuLine } from "./LookMenu";
import { Markdown } from "./Markdown";

/** A note anywhere on the board, over what's there. Clicking it writes in it, dragging it moves it. One left empty is gone. */
export const Note = memo(function Note({ note, push }: { note: NoteType; push: number }) {
  const edit = useStore((s) => s.edit);
  const update = useStore((s) => s.updateNote);
  const remove = useStore((s) => s.deleteNote);
  const editing = useStore((s) => s.editing?.type === "note" && s.editing.id === note.id);
  const moving = useStore((s) => (s.moving?.notes.includes(note.id) ? s.moving : null));
  const text = "text-[13px] leading-[19px] text-fg";

  const done = () => {
    edit(null);
    // As it is now, with what was just written.
    if (!useStore.getState().notes.find((n) => n.id === note.id)?.text) void remove(note.id);
  };
  return (
    <div
      data-note={note.id}
      data-card
      data-look={note.color}
      onPointerDown={(e) => startMove(e, { note: note.id })}
      className={cn(
        "group/note absolute rounded-md border bg-[color-mix(in_srgb,var(--look)_16%,var(--bg-raised))] shadow-md shadow-black/20",
        editing ? "border-look-focus" : "border-look-border",
        moving ? "z-30" : "z-10",
      )}
      style={{ left: note.x, top: note.y + push, width: NOTE_WIDTH, ...movedBy(moving) }}
    >
      {editing ? (
        <div className="flex px-3 py-2.5">
          <Editable label="Note" value={note.text} multiline placeholder="Write a note" focus onSave={(text) => void update(note.id, { text })} onDone={done} className={cn(text, "min-w-0 flex-1")} />
        </div>
      ) : (
        <>
          <button type="button" title="Click to write, drag to move" onClick={() => edit({ type: "note", id: note.id })} className="block min-h-10 w-full rounded-md px-3 py-2.5 text-left">
            {note.text ? <Markdown text={note.text} className={text} /> : <span className={cn(text, "text-fg-faint!")}>Write a note</span>}
          </button>
          <BoardMenu
            label="Color of the note, and more"
            trigger={<Ellipsis className="size-3.5" />}
            className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md bg-bg-raised text-fg-subtle opacity-0 group-hover/note:opacity-100 hover:bg-bg-hover hover:text-fg focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            {() => (
              <>
                <LookPicker color={note.color} onChange={(look) => void update(note.id, look)} />
                <MenuLine />
                <DeleteItem label="Delete note" warning="This can't be undone." onDelete={() => void remove(note.id)} />
              </>
            )}
          </BoardMenu>
        </>
      )}
    </div>
  );
});
