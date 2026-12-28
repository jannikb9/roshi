import { insertNewlineContinueMarkupCommand, deleteMarkupBackward, markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Prec, type Range } from "@codemirror/state";
import { type Command, Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";

type Tree = ReturnType<typeof syntaxTree>;
type Node = Tree["topNode"];

/** How far the text of a list's item is in from that of the list around it. */
const INDENT = 18;

/** What stands for "- ", "1. " or "- [ ] " in front of a list's item. */
class ListMarker extends WidgetType {
  constructor(
    readonly text: string,
    /** For a checklist's item, whether it's checked, and where the character is that says so. */
    readonly check: { done: boolean; at: number } | null,
  ) {
    super();
  }
  eq(other: ListMarker) {
    return other.text === this.text && other.check?.done === this.check?.done && other.check?.at === this.check?.at;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("span");
    dom.className = "md-marker";
    const { check } = this;
    if (!check) {
      dom.textContent = this.text;
      return dom;
    }
    const box = dom.appendChild(document.createElement("span"));
    box.className = "md-check";
    box.role = "checkbox";
    box.ariaChecked = String(check.done);
    box.ariaLabel = "Done";
    box.onmousedown = (e) => {
      e.preventDefault();
      view.dispatch({ changes: { from: check.at, to: check.at + 1, insert: check.done ? " " : "x" }, userEvent: "input" });
    };
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}

class Rule extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const dom = document.createElement("span");
    dom.className = "md-rule";
    return dom;
  }
}

const hidden = Decoration.replace({});
const rule = Decoration.replace({ widget: new Rule() });
const styles: Record<string, Decoration> = Object.fromEntries(
  Object.entries({ StrongEmphasis: "md-strong", Emphasis: "md-em", Strikethrough: "md-del", InlineCode: "md-code", Link: "md-link", Image: "md-link", Autolink: "md-link", URL: "md-link" }).map(([name, className]) => [name, Decoration.mark({ class: className })]),
);
const lineStyles: Record<string, string> = { Blockquote: "md-quote", FencedCode: "md-pre", CodeBlock: "md-pre", Table: "md-table" };
/** The characters that only say how what they're around looks. */
const marks = new Set(["EmphasisMark", "StrikethroughMark", "CodeMark", "CodeInfo"]);

const depthOf = (node: Node) => {
  let depth = 0;
  for (let up = node.parent; up; up = up.parent) if (up.name === "ListItem") depth++;
  return depth;
};

/** How the text looks, and which parts of it the cursor passes over in one go. */
function decorate(state: EditorState, focused: boolean): { decorations: DecorationSet; atoms: DecorationSet } {
  const { doc, selection } = state;
  const all: Range<Decoration>[] = [];
  const atoms: Range<Decoration>[] = [];
  // Where you're writing, what's hidden shows, so that it can be changed.
  const near = (from: number, to: number) => focused && selection.ranges.some((r) => r.from <= to && r.to >= from);
  const hide = (from: number, to: number) => {
    if (to > from) all.push(hidden.range(from, to));
  };
  const eachLine = (node: Node, className: string) => {
    const last = doc.lineAt(node.to).number;
    for (let n = doc.lineAt(node.from).number; n <= last; n++) all.push(Decoration.line({ class: className }).range(doc.line(n).from));
  };

  (ensureSyntaxTree(state, doc.length, 50) ?? syntaxTree(state)).iterate({
    enter: ({ node }) => {
      const { name, from, to } = node;
      const parent = node.parent;
      if (from === to) return;
      if (lineStyles[name]) return eachLine(node, lineStyles[name]);

      if (/^(ATX|Setext)Heading/.test(name)) {
        const mark = node.lastChild;
        // A single dash below a line is more likely the start of a list.
        if (name.startsWith("Setext") && (!mark || mark.to - mark.from < 3)) return;
        return eachLine(node, "md-heading");
      }
      if (name === "HeaderMark" && parent) {
        if (near(doc.lineAt(parent.from).from, parent.to) || (parent.name.startsWith("Setext") && to - from < 3)) return;
        // With the space between it and the text.
        const after = from === parent.from ? /^[ \t]*/.exec(doc.sliceString(to, parent.to))![0].length : 0;
        return hide(from, to + after);
      }
      if (name === "HorizontalRule") {
        if (!near(from, to)) all.push(rule.range(from, to));
        return;
      }
      if (name === "QuoteMark") {
        const line = doc.lineAt(from);
        if (!near(line.from, line.to)) hide(from, Math.min(line.to, doc.sliceString(to, to + 1) === " " ? to + 1 : to));
        return;
      }
      if (name === "ListMark" && parent) return listMark(node, parent);

      if ((name === "Link" || name === "Image") && node.getChild("URL")) {
        const [open, close] = node.getChildren("LinkMark");
        if (!near(from, to) && open && close && close.from > open.to && doc.lineAt(close.from).to >= to) {
          hide(open.from, open.to);
          hide(close.from, to);
        }
        all.push(styles[name].range(from, to));
        // Only what's in its text is left to style.
        return;
      }
      if (name === "Link" || name === "Image") return;
      if (name === "URL" && (parent?.name === "Link" || parent?.name === "Image")) return;
      if (styles[name]) all.push(styles[name].range(from, to));
      if (marks.has(name) && parent && !near(parent.from, parent.to)) hide(from, to);
      if (name === "Escape" && !near(from, to)) hide(from, from + 1);
    },
  });

  function listMark(mark: Node, item: Node) {
    const line = doc.lineAt(mark.from);
    // Until there's a space after it, it isn't a list yet.
    if (!/[ \t]/.test(doc.sliceString(mark.to, mark.to + 1))) return;
    const task = item.getChild("Task")?.getChild("TaskMarker");
    let end = mark.to + 1;
    let check: ListMarker["check"] = null;
    if (task && task.to < line.to) {
      check = { done: /x/i.test(doc.sliceString(task.from, task.to)), at: task.from + 1 };
      end = task.to + 1;
    }
    const first = !doc.sliceString(line.from, mark.from).trim();
    const text = doc.sliceString(mark.from, mark.to);
    const marker = Decoration.replace({ widget: new ListMarker(/\d/.test(text) ? text : "•", check) }).range(first ? line.from : mark.from, end);
    all.push(marker);
    atoms.push(marker);
    if (first) all.push(Decoration.line({ class: "md-item", attributes: { style: `padding-left: ${depthOf(mark) * INDENT}px` } }).range(line.from));
  }

  return { decorations: Decoration.set(all, true), atoms: Decoration.set(atoms, true) };
}

const looks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atoms: DecorationSet;
    constructor(view: EditorView) {
      ({ decorations: this.decorations, atoms: this.atoms } = decorate(view.state, view.hasFocus));
    }
    update(update: ViewUpdate) {
      if (!update.docChanged && !update.selectionSet && !update.focusChanged && syntaxTree(update.startState) === syntaxTree(update.state)) return;
      ({ decorations: this.decorations, atoms: this.atoms } = decorate(update.state, update.view.hasFocus));
    }
  },
  {
    decorations: (v) => v.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atoms ?? Decoration.none),
  },
);

const ITEM = /^([ \t]*)([-*+]|\d+[.)])[ \t]/;

/** Puts the list's items that are selected a level further in or out. Anywhere else, Tab goes on to the next field. */
const nest =
  (further: boolean): Command =>
  ({ state, dispatch }) => {
    const { from, to } = state.selection.main;
    const changes = [];
    let inList = false;
    for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
      const line = state.doc.line(n);
      const item = ITEM.exec(line.text);
      if (!item) continue;
      inList = true;
      // Below the text of the item it goes into, which is where Markdown wants it.
      const above = n > 1 ? ITEM.exec(state.doc.line(n - 1).text) : null;
      if (further && above && above[1].length >= item[1].length) changes.push({ from: line.from, insert: " ".repeat(above[1].length + above[2].length + 1 - item[1].length) });
      if (!further && item[1]) {
        let out = 0;
        for (let up = n - 1; up > 0; up--) {
          const other = ITEM.exec(state.doc.line(up).text);
          if (!other) break;
          if (other[1].length < item[1].length) {
            out = other[1].length;
            break;
          }
        }
        changes.push({ from: line.from + out, to: line.from + item[1].length });
      }
    }
    if (changes.length) dispatch(state.update({ changes, userEvent: "input.indent", scrollIntoView: true }));
    return inList;
  };

/**
 * Markdown that looks like what it means while it's written. The text stays exactly as it's typed:
 * this only changes how it's shown, and what's hidden comes back where the cursor is.
 */
export const liveMarkdown: Extension = [
  markdown({ base: markdownLanguage, addKeymap: false, completeHTMLTags: false }),
  looks,
  Prec.high(
    keymap.of([
      { key: "Enter", run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
      { key: "Backspace", run: deleteMarkupBackward },
      { key: "Tab", run: nest(true), shift: nest(false) },
    ]),
  ),
];
