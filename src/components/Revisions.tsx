import { Trash2, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../lib/api";
import { cn, plural } from "../lib/utils";
import { useStore } from "../store";
import type { Counts, PickedBoard, Replacement, Revision } from "../types";
import { Sheet } from "./Dialogs";
import { Button, IconButton } from "./ui";

const note = "text-[12px] leading-[18px] text-fg-subtle";

const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric" });

/** "Today, 17:40", or with its date, and its year when that's another one. */
function when(ms: number): string {
  const at = new Date(ms);
  const now = new Date();
  const year = at.getFullYear() === now.getFullYear() ? undefined : "numeric";
  const date = at.toDateString() === now.toDateString() ? "Today" : at.toLocaleDateString("en-US", { month: "short", day: "numeric", year });
  return `${date}, ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

/** What the file is called unless you change it. */
function fileName(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `Roshi board ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** Saving the board as a revision, and the list of those saved: File > Save… and File > Revisions. */
export function Revisions() {
  const shown = useStore((s) => s.revisions);
  if (!shown) return null;
  return shown === "save" ? <SaveRevision /> : <RevisionList />;
}

function SaveRevision() {
  const set = useStore((s) => s.set);
  const save = useStore((s) => s.saveRevision);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => set({ revisions: null });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await save(name.trim() || `Revision of ${day(Date.now())}`);
      close();
    } catch (e) {
      setError(`The board wasn't saved: ${e}`);
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={close} title="Save the board" className="w-[440px] max-w-[calc(100vw-32px)]">
      <p className={cn("mt-1", note)}>Saves a revision, which is a copy of the whole board as it is now. Find it again under File, Revisions.</p>
      <form onSubmit={(e) => void submit(e)}>
        <input
          aria-label="Name of the revision"
          placeholder={`Revision of ${day(Date.now())}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="selectable mt-4 h-8 w-full rounded-md border border-border bg-bg-inset px-2 text-[13px] text-fg outline-none placeholder:text-fg-faint focus:border-accent"
        />
        {error && <Failure>{error}</Failure>}
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            Save <span className="opacity-70">↵</span>
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** "2 problem spaces, 5 routines, 3 runs, 1 task". */
const contentsOf = (counts: Counts) => [plural(counts.spaces, "problem space"), plural(counts.tasks, "routine"), plural(counts.runs, "run"), plural(counts.actionItems, "task")].join(", ");

function RevisionList() {
  const set = useStore((s) => s.set);
  const restore = useStore((s) => s.restoreRevision);
  const importBoard = useStore((s) => s.importBoard);
  const importWorkspace = useStore((s) => s.importWorkspace);
  const inTurn = useStore((s) => s.afterChanges);
  const [revisions, setRevisions] = useState<Revision[] | null>(null);
  const [picked, setPicked] = useState<{ id: string; replacement: Replacement } | null>(null);
  const [file, setFile] = useState<PickedBoard | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => !busy && set({ revisions: null });
  const list = async () => setRevisions(await api.revisions());

  /** One thing at a time, each saying how it went. */
  const attempt = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setDone(null);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };
  // Not as an attempt, which disables the buttons: the dialog opens with the first of them in focus.
  useEffect(() => void list().catch((e) => setError(String(e))), []);

  const look = (revision: Revision) =>
    attempt(async () => {
      const replacement = await inTurn(() => api.previewRestore(revision.id, useStore.getState()));
      setPicked({ id: revision.id, replacement });
    });
  const open = () =>
    attempt(async () => {
      try {
        setFile(await api.pickBoard());
      } catch (e) {
        throw `${e} Nothing was imported.`;
      }
    });
  /** What was imported is what's shown then: in this list only if it's this workspace's board that was replaced. */
  const importInto = (file: PickedBoard, into: string | null, work: () => Promise<void>) =>
    attempt(async () => {
      const here = into === useStore.getState().workspace;
      try {
        await work();
      } catch (e) {
        throw `${e} Nothing was imported.`;
      }
      if (!here) return set({ revisions: null });
      setFile(null);
      setDone(`Imported “${file.name}”. If there was a board before, it's the first revision below.`);
      await list();
    });
  const putBack = ({ id, replacement }: NonNullable<typeof picked>) =>
    attempt(async () => {
      try {
        await restore(id);
      } catch (e) {
        throw `${e} Your board is as it was.`;
      } finally {
        setPicked(null);
      }
      setDone(`Restored “${replacement.name}”.${isEmpty(replacement.now) ? "" : " The board from before is the first revision below."}`);
      await list();
    });
  const exportBoard = () =>
    attempt(async () => {
      const file = await inTurn(() => api.exportBoard(fileName(), useStore.getState()));
      if (file) setDone(`Exported to “${file}”.`);
    });
  const remove = (id: string) =>
    attempt(async () => {
      await api.deleteRevision(id);
      setDeleting(null);
      await list();
    });

  if (picked) return <ConfirmRestore replacement={picked.replacement} busy={busy} onCancel={() => !busy && setPicked(null)} onRestore={() => void putBack(picked)} />;
  if (file) {
    const cancel = () => {
      if (busy) return;
      setFile(null);
      setError(null);
    };
    return (
      <ImportBoard
        file={file}
        busy={busy}
        error={error}
        onCancel={cancel}
        onCreate={(name) => void importInto(file, null, () => importWorkspace(file.path, name))}
        onReplace={(into) => void importInto(file, into, () => importBoard(file.path, into))}
      />
    );
  }
  return (
    <Sheet open onClose={close} title="Revisions" className="flex max-h-[85vh] w-[620px] max-w-[calc(100vw-32px)] flex-col">
      <p className={cn("mt-1 max-w-[66ch] pr-6", note)}>
        A revision is a copy of the whole board: problem spaces, groups, routines with their prompts and order, runs with their results and artifacts, and tasks. Save one with ⌘S.
      </p>
      {done && (
        <p role="status" className="mt-3 text-[12px] leading-[18px] break-words text-add">
          {done}
        </p>
      )}
      {error && <Failure>{error}</Failure>}
      <ul className="-mx-2 mt-3 min-h-0 flex-1 overflow-y-auto">
        {revisions?.map((r) => (
          <li key={r.id} className="flex items-center gap-1.5 rounded-lg p-2 hover:bg-bg-hover">
            <div className="min-w-0 flex-1">
              <div title={r.name} className={cn("truncate text-[13px]", r.automatic ? "text-fg-muted" : "font-medium text-fg")}>
                {r.name}
              </div>
              <div className={note}>
                {when(r.createdAt)}
                {r.automatic && " · saved automatically"}
              </div>
              <div className={note}>
                {contentsOf(r.counts)}
              </div>
            </div>
            {deleting === r.id ? (
              <>
                <Button onClick={() => setDeleting(null)}>Keep</Button>
                <Button variant="outline" className="text-del hover:text-del" disabled={busy} onClick={() => void remove(r.id)}>
                  Delete for good
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" disabled={busy} onClick={() => void look(r)}>
                  Restore…
                </Button>
                <IconButton label="Delete" aria-label={`Delete ${r.name}`} className="size-7" onClick={() => setDeleting(r.id)}>
                  <Trash2 className="size-3.5" />
                </IconButton>
              </>
            )}
          </li>
        ))}
        {revisions?.length === 0 && <li className={cn("p-2", note)}>Nothing is saved yet.</li>}
      </ul>
      <div className="-mx-5 mt-3 flex items-start gap-2 border-t border-border-subtle px-5 pt-4">
        <p className={cn("flex-1", note)}>Export writes the board to a file, without runs in progress. Your settings, the connected agent and your Linear login are never in it.</p>
        <Button variant="outline" disabled={busy} onClick={() => void open()}>
          Import…
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void exportBoard()}>
          Export…
        </Button>
      </div>
      <IconButton label="Close" shortcut="Esc" className="absolute top-4 right-4" onClick={close}>
        <X className="size-4" />
      </IconButton>
    </Sheet>
  );
}

const kinds: [keyof Counts, string][] = [
  ["spaces", "Problem spaces"],
  ["groups", "Groups"],
  ["tasks", "Routines"],
  ["runs", "Runs"],
  ["artifacts", "Artifacts"],
  ["actionItems", "Tasks"],
  ["notes", "Notes"],
];

const isEmpty = (counts: Counts) => kinds.every(([key]) => counts[key] === 0);

/** "“A”", "“A” and “B”", "“A”, “B” and 3 more". */
function named(titles: string[]): string {
  const shown = titles.slice(0, titles.length > 3 ? 2 : 3).map((t) => `“${t}”`);
  if (titles.length > shown.length) shown.push(`${titles.length - shown.length} more`);
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** What replacing a board does to it. */
function Changes({ replacement: r, file }: { replacement: Replacement; file: boolean }) {
  const runs = (titles: string[]) => `The ${titles.length === 1 ? "run" : "runs"} in progress of ${named(titles)}`;
  return (
    <>
      <table className="tabular mt-3 w-full text-[12px] text-fg-muted">
        <thead>
          <tr className="border-b border-border-subtle text-right text-fg-subtle">
            <td />
            <th className="py-1.5 font-normal">Now</th>
            <th className="font-normal">After</th>
          </tr>
        </thead>
        <tbody>
          {kinds.map(([key, label]) => (
            <tr key={key} className="border-b border-border-subtle text-right">
              <th className="py-1.5 text-left font-normal">{label}</th>
              <td>{r.now[key]}</td>
              <td className={cn(r.now[key] !== r.after[key] && "font-semibold text-fg")}>{r.after[key]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mt-3 list-disc space-y-1.5 pl-4 text-[12px] leading-[18px] text-fg-muted">
        {!isEmpty(r.now) && <li>The board as it is now is saved as a revision first, so you can go back to it.</li>}
        {r.kept.length > 0 && (
          <li>
            {runs(r.kept)} {r.kept.length === 1 ? "stays, and its agent" : "stay, and their agents"} can hand {r.kept.length === 1 ? "it" : "them"} in.
          </li>
        )}
        {r.lost.length > 0 && (
          <li className="text-warn">
            {runs(r.lost)} {r.lost.length === 1 ? "goes, because its routine isn't" : "go, because their routines aren't"} in this {file ? "file" : "revision"}. {r.lost.length === 1 ? "Its agent can't hand it" : "Their agents can't hand them"} in.
          </li>
        )}
        <li>The run limits, the connected agent and Linear stay as they are.</li>
      </ul>
    </>
  );
}

const sheet = "max-h-[85vh] w-[620px] max-w-[calc(100vw-32px)] overflow-y-auto break-words";

/** What restoring a revision does, before it's done. */
function ConfirmRestore({ replacement, busy, onCancel, onRestore }: { replacement: Replacement; busy: boolean; onCancel: () => void; onRestore: () => void }) {
  return (
    <Sheet open onClose={onCancel} keep title={`Restore “${replacement.name}”?`} className={sheet}>
      <p className={cn("mt-1", note)}>Saved: {when(replacement.savedAt)}. It replaces everything on the board.</p>
      <Changes replacement={replacement} file={false} />
      <div className="mt-4 flex justify-end gap-2">
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={onRestore}>
          Restore revision
        </Button>
      </div>
    </Sheet>
  );
}

/** Where a picked file goes: into a workspace of its own, unless you pick one whose board it replaces. */
function ImportBoard({ file, busy, error, onCancel, onCreate, onReplace }: { file: PickedBoard; busy: boolean; error: string | null; onCancel: () => void; onCreate: (name: string) => void; onReplace: (into: string) => void }) {
  const workspaces = useStore((s) => s.workspaces);
  const open = useStore((s) => s.workspace);
  const inTurn = useStore((s) => s.afterChanges);
  const [replaces, setReplaces] = useState(false);
  const [name, setName] = useState(file.name);
  const [into, setInto] = useState(open);
  const [preview, setPreview] = useState<{ into: string; replacement: Replacement } | { into: string; error: string } | null>(null);
  useEffect(() => {
    if (!replaces) return;
    let current = true;
    inTurn(() => api.previewImport(into, file.path, useStore.getState())).then(
      (replacement) => current && setPreview({ into, replacement }),
      (e) => current && setPreview({ into, error: String(e) }),
    );
    return () => void (current = false);
  }, [replaces, into, file.path, inTurn]);
  // Not what the workspace picked before would become.
  const shown = replaces && preview?.into === into ? preview : null;
  const ready = replaces ? shown !== null && "replacement" in shown : name.trim() !== "";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !ready) return;
    if (replaces) onReplace(into);
    else onCreate(name.trim());
  };
  const choice = "flex w-fit items-center gap-2 text-[13px] font-medium text-fg";
  return (
    <Sheet open onClose={onCancel} keep title={`Import “${file.name}”`} className={sheet}>
      <p className={cn("mt-1", note)}>
        Exported: {when(file.savedAt)}. {contentsOf(file.counts)}.
      </p>
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="mt-4 space-y-4">
          <legend className="sr-only">Where the board goes</legend>
          <div>
            <label className={choice}>
              <input type="radio" name="where" checked={!replaces} onChange={() => setReplaces(false)} className="accent-accent" />
              Create a new workspace
            </label>
            {!replaces && (
              <div className="mt-2 pl-5.5">
                <input
                  aria-label="Name of the workspace"
                  placeholder="Name of the workspace"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="selectable h-8 w-full rounded-md border border-border bg-bg-inset px-2 text-[13px] text-fg outline-none placeholder:text-fg-faint focus:border-accent"
                />
                <p className={cn("mt-1.5", note)}>Your other workspaces stay as they are. The new one has no agent until you connect one.</p>
              </div>
            )}
          </div>
          <div>
            <label className={choice}>
              <input type="radio" name="where" checked={replaces} onChange={() => setReplaces(true)} className="accent-accent" />
              Replace an existing workspace
            </label>
            {replaces && (
              <div className="mt-2 pl-5.5">
                <select aria-label="Workspace to replace" value={into} onChange={(e) => setInto(e.target.value)} className="h-8 w-full rounded-md border border-border bg-bg px-1.5 text-[13px] text-fg">
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                      {w.id === open ? " (open now)" : ""}
                    </option>
                  ))}
                </select>
                {shown && ("replacement" in shown ? <Changes replacement={shown.replacement} file /> : <Failure>{shown.error}</Failure>)}
              </div>
            )}
          </div>
        </fieldset>
        {error && <Failure>{error}</Failure>}
        <div className="mt-4 flex justify-end gap-2">
          <Button disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !ready}>
            {replaces ? "Replace workspace" : "Create workspace"}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function Failure({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-3 text-[12px] leading-[18px] break-words text-del">
      {children}
    </p>
  );
}
