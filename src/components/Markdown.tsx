import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import { cn } from "../lib/utils";

const elements = ["p", "br", "strong", "em", "code", "pre", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "a"];

const heading: Components["h1"] = ({ children }) => <p className="font-semibold text-fg">{children}</p>;

const components: Components = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  strong: ({ children }) => <strong className="font-semibold text-fg-muted">{children}</strong>,
  ul: ({ children }) => <ul className="list-disc space-y-0.5 pl-4">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="list-decimal space-y-0.5 pl-5">
      {children}
    </ol>
  ),
  blockquote: ({ children }) => <blockquote className="space-y-2 border-l-2 border-border pl-2.5">{children}</blockquote>,
  code: ({ children }) => <code className="rounded-[5px] bg-bg-active px-1 py-px font-mono text-[85%]">{children}</code>,
  // Wraps its lines: scrolling over the board moves the board, so nothing on it can scroll itself.
  pre: ({ children }) => (
    <pre className="rounded-md border border-border-subtle bg-bg-inset px-2.5 py-2 font-mono leading-[1.5] whitespace-pre-wrap [&>code]:bg-transparent [&>code]:p-0">{children}</pre>
  ),
  // Following a link would replace the app in its own window, so it only says where it leads.
  a: ({ children, href }) => (
    <span title={href} className="underline decoration-border-strong underline-offset-2">
      {children}
    </span>
  ),
};

/** A description's Markdown: the basics, with line breaks kept as they were typed. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("space-y-2 break-words", className)}>
      <ReactMarkdown remarkPlugins={[remarkBreaks]} allowedElements={elements} unwrapDisallowed components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** A description's first line of text, without what makes it a heading, a quote or a list. */
export function firstLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim() && !/^\s*(```|~~~)/.test(l)) ?? "";
  return line.replace(/^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)])\s+)*/, "");
}
