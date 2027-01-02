import { Check, Play, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ComponentProps } from "react";
import { useStore } from "../store";
import type { Workspace } from "../types";
import { Button, Tooltip } from "./ui";

/** Has an agent do something now. Roshi can't start one, so it copies what to tell it. */
export function PromptButton({ action, icon: Icon = Play, title, hint, prompt, ...props }: { action: string; icon?: LucideIcon; title: string; hint: string; prompt: (workspace: Workspace) => string } & ComponentProps<typeof Button>) {
  const workspace = useStore((s) => s.workspaces.find((w) => w.id === s.workspace));
  const set = useStore((s) => s.set);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 4000);
    return () => clearTimeout(timer);
  }, [copied]);
  if (!workspace) return null;
  const copy = () =>
    navigator.clipboard.writeText(prompt(workspace)).then(
      () => setCopied(true),
      (e) => set({ saveError: `The prompt wasn't copied: ${e}` }),
    );
  return (
    <Tooltip label={hint}>
      <Button aria-label={`${action} “${title}”`} onClick={() => void copy()} {...props}>
        {copied ? <Check className="size-3.5" /> : <Icon className="size-3.5" />}
        <span aria-live="polite">{copied ? "Copied" : action}</span>
      </Button>
    </Tooltip>
  );
}
