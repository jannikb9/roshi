import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { api } from "../lib/api";
import { cn } from "../lib/utils";
import { useStore } from "../store";
import { CheckBox } from "./ui";

const elements = ["p", "br", "strong", "em", "code", "pre", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "a", "hr", "del", "input", "img", "table", "thead", "tbody", "tr", "th", "td"];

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
  li: ({ children, className }) => <li className={className === "task-list-item" ? "-ml-4 list-none" : undefined}>{children}</li>,
  // Only ever a checklist's.
  input: ({ checked }) => (
    <span role="img" aria-label={checked ? "Done" : "Not done"} className="mr-1.5 inline-block align-[-2px]">
      <CheckBox checked={!!checked} />
    </span>
  ),
  hr: () => <hr className="border-border-subtle" />,
  // Nothing is loaded from elsewhere, so it only says what's in it.
  img: ({ alt, src }) => <span title={typeof src === "string" ? src : undefined}>{alt || "Image"}</span>,
  // Only a table too wide even with its cells wrapped scrolls.
  table: ({ children }) => (
    <div className="overflow-x-auto rounded-md border border-border-subtle">
      <table className="w-full border-collapse">{children}</table>
    </div>
  ),
  tr: ({ children }) => <tr className="border-border-subtle in-[tbody]:border-t">{children}</tr>,
  th: ({ children, style }) => (
    <th style={style} className="bg-bg-inset px-2.5 py-1.5 text-left align-bottom font-semibold text-fg-muted">
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td style={style} className="px-2.5 py-1.5 align-top">
      {children}
    </td>
  ),
  blockquote: ({ children }) => <blockquote className="space-y-2 border-l-2 border-border pl-2.5">{children}</blockquote>,
  code: ({ children }) => <code className="rounded-[5px] bg-bg-active px-1 py-px font-mono text-[85%]">{children}</code>,
  // Wraps its lines: scrolling over the board moves the board, so nothing on it can scroll itself.
  pre: ({ children }) => (
    <pre className="rounded-md border border-border-subtle bg-bg-inset px-2.5 py-2 font-mono leading-[1.5] whitespace-pre-wrap [&>code]:bg-transparent [&>code]:p-0">{children}</pre>
  ),
  // Only says where it leads: most text is in something that a click opens or edits.
  a: ({ children, href }) => (
    <span title={href} className="underline decoration-border-strong underline-offset-2">
      {children}
    </span>
  ),
};

const open = (url: string) => api.openLink(url).catch((e) => useStore.getState().set({ saveError: `The link didn't open: ${e}` }));

const withLinks: Components = {
  ...components,
  // Not an anchor: following one, as its context menu can too, would replace the app in its own window.
  a: ({ children, href }) =>
    /^(https?|mailto):/i.test(href ?? "") ? (
      <span
        role="link"
        tabIndex={0}
        title={href}
        onClick={() => {
          // Selecting its text ends in a click too.
          if (window.getSelection()?.isCollapsed ?? true) void open(href!);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          void open(href!);
        }}
        className="cursor-pointer rounded-xs underline decoration-border-strong underline-offset-2 hover:text-fg hover:decoration-current"
      >
        {children}
      </span>
    ) : (
      <span title={href}>{children}</span>
    ),
};

// A single tilde is how agents write "about": ~5 min.
const plugins: Options["remarkPlugins"] = [[remarkGfm, { singleTilde: false }], remarkBreaks];

/** A text's Markdown as GitHub has it, with line breaks kept as they were typed. With `links`, a click on one opens it: not for text that's in a button. */
export function Markdown({ text, links, className }: { text: string; links?: boolean; className?: string }) {
  return (
    <div className={cn("space-y-2 break-words", className)}>
      <ReactMarkdown remarkPlugins={plugins} allowedElements={elements} unwrapDisallowed components={links ? withLinks : components}>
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
