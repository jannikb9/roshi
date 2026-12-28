import { useState } from "react";
import { useStore } from "../store";
import { Button } from "./ui";

/** Says that macOS will ask for a password, and why, before it does. */
export function KeychainNotice({ of, disconnect }: { /** The workspace. */ of: string; disconnect?: boolean }) {
  const load = useStore((s) => s.loadLinear);
  const remove = useStore((s) => s.disconnectLinear);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };
  return (
    <div className="max-w-[60ch] text-[12px] leading-[18px] text-fg-subtle">
      <p className="font-medium text-fg-muted">Linear is connected, but macOS needs your OK</p>
      <p className="mt-1">
        Roshi keeps your access to Linear in your Mac's keychain. After Roshi is updated, macOS checks with you before the new version may use it. When you continue, it asks for your keychain password, usually the one you
        log in to your Mac with. Roshi never sees that password.
      </p>
      <p className="mt-1">Choose “Always Allow”, so that it doesn't ask again until the next update.</p>
      <div className="mt-2 flex gap-2">
        <Button variant="outline" disabled={busy} onClick={() => void attempt(() => load(of, true))}>
          {busy ? "Waiting for macOS…" : "Continue"}
        </Button>
        {disconnect && (
          <Button disabled={busy} onClick={() => void attempt(() => remove(of, true))}>
            Disconnect
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 break-words text-del">
          {error}
        </p>
      )}
    </div>
  );
}
