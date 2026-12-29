import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { api, isTauri } from "../lib/api";
import { formatReleaseDate, releasesSince } from "../lib/changelog";
import { useStore } from "../store";
import type { AvailableUpdate } from "../types";
import { Sheet } from "./Dialogs";
import { Markdown } from "./Markdown";
import { Button } from "./ui";

/** The first check lets the app settle, and later ones find releases while it stays open. */
const FIRST_CHECK_MS = 5_000;
const CHECK_MS = 6 * 60 * 60_000;

/** What there is to say. `asked` if it's the answer to "Check for Updates…". */
type News = { asked: boolean } & ({ update: AvailableUpdate } | { current: string } | { error: string });

/** Whether a dialog can open without getting in the way: over another one, or for one nobody asked for, while you write. */
function isFree(asked: boolean) {
  const s = useStore.getState();
  if (s.switching || s.dragging || document.querySelector("[role=dialog]")) return false;
  return asked || !document.activeElement?.closest("input, textarea, select, [contenteditable]");
}

/**
 * Offers a new version, with what changed since the running one. After "Later" the same version is
 * only offered again at the next launch, or from the menu.
 */
export function UpdateDialog() {
  const open = useStore((s) => s.updateOpen);
  const set = useStore((s) => s.set);
  const [news, setNews] = useState<News | null>(null);
  const declined = useRef<string | null>(null);

  useEffect(() => {
    const isOpen = () => useStore.getState().updateOpen;
    const check = async () => {
      if (isOpen()) return;
      // Offline, or GitHub is down: the next check may do better.
      const update = await api.checkUpdate().catch(() => null);
      if (update && update.version !== declined.current && !isOpen()) setNews({ asked: false, update });
    };
    const ask = async () => {
      if (isOpen()) return;
      const answer = await api
        .checkUpdate()
        .then(async (update) => (update ? { update } : { current: await api.appVersion() }))
        .catch((e) => ({ error: String(e) }));
      if (!isOpen()) setNews({ asked: true, ...answer });
    };
    const stop = isTauri ? listen("check-for-updates", () => void ask()) : null;
    // A development build isn't a release, so it only checks when it's asked to.
    const automatic = !(isTauri && import.meta.env.DEV);
    const first = automatic ? setTimeout(() => void check(), FIRST_CHECK_MS) : undefined;
    const later = automatic ? setInterval(() => void check(), CHECK_MS) : undefined;
    return () => {
      void stop?.then((unlisten) => unlisten());
      clearTimeout(first);
      clearInterval(later);
    };
  }, []);

  // News waits for its moment.
  useEffect(() => {
    if (!news || open) return;
    const show = () => isFree(news.asked) && set({ updateOpen: true });
    show();
    const timer = setInterval(show, 1000);
    return () => clearInterval(timer);
  }, [news, open, set]);

  if (!news || !open) return null;
  const close = () => {
    if ("update" in news) declined.current = news.update.version;
    setNews(null);
    set({ updateOpen: false });
  };
  if ("update" in news) return <Offer update={news.update} onClose={close} />;
  return (
    <Sheet open onClose={close} title={"error" in news ? "Couldn't check for updates" : "You're up to date"} className="w-[360px]">
      <p className="mt-2 text-[13px] leading-5 break-words text-fg-muted">{"error" in news ? news.error : `Roshi ${news.current} is the newest version.`}</p>
      <div className="mt-4 flex justify-end">
        <Button variant="primary" onClick={close}>
          OK
        </Button>
      </div>
    </Sheet>
  );
}

/** How far it is: with `at` of the download, if that's known. */
type Step = { is: "offered" } | { is: "downloading"; at: number | null } | { is: "installing" } | { is: "failed"; error: string };

function Offer({ update, onClose }: { update: AvailableUpdate; onClose: () => void }) {
  const [step, setStep] = useState<Step>({ is: "offered" });
  const busy = step.is === "downloading" || step.is === "installing";
  const releases = releasesSince(update.changelog, update.currentVersion);

  const install = async () => {
    setStep({ is: "downloading", at: null });
    try {
      await api.downloadUpdate(({ downloaded, total }) => setStep({ is: "downloading", at: total ? Math.min(1, downloaded / total) : null }));
      setStep({ is: "installing" });
      await api.installUpdate();
    } catch (e) {
      setStep({ is: "failed", error: String(e) });
    }
  };

  return (
    // Closing it on the way would hide that the app is about to restart.
    <Sheet open onClose={() => !busy && onClose()} keep quiet title={`Roshi ${update.version} is available`} className="flex max-h-[85vh] w-[480px] max-w-[calc(100vw-32px)] flex-col">
      <p className="mt-0.5 text-[12px] text-fg-subtle">You have {update.currentVersion}.</p>
      {releases.length > 0 && (
        <div className="mt-4 min-h-0 space-y-4 overflow-y-auto">
          {releases.map((release) => (
            <section key={release.version}>
              <h3 className="mb-1.5 flex items-baseline gap-2 text-[13px] font-semibold text-fg">
                {release.version}
                {release.date && <span className="text-[12px] font-normal text-fg-faint">{formatReleaseDate(release.date)}</span>}
              </h3>
              <Markdown text={release.notes} links className="text-[13px] leading-5 text-fg-muted" />
            </section>
          ))}
        </div>
      )}
      {step.is === "failed" && (
        <p role="alert" className="mt-4 text-[12px] break-words text-del">
          The update failed, and you still have {update.currentVersion}. {step.error}
        </p>
      )}
      <div className="mt-4 flex items-center justify-end gap-2">
        {busy && (
          <p role="status" className="mr-auto text-[12px] text-fg-subtle tabular-nums">
            {step.is === "installing" ? "Installing…" : `Downloading…${step.at === null ? "" : ` ${Math.round(step.at * 100)}%`}`}
          </p>
        )}
        <Button disabled={busy} onClick={onClose}>
          Later
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void install()}>
          {step.is === "failed" ? "Try again" : "Update and restart"}
        </Button>
      </div>
    </Sheet>
  );
}
