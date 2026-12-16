import { isolateHistory } from '@codemirror/commands';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { Compartment, type ChangeSpec, type EditorState } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { ThemeEngine } from '../theme-engine';
import { frontmatterEnd } from './syntax';
import { formatTable } from './table-format';

/**
 * Block: markdown-view. With Settings → Tidy Markdown tables on, a table is
 * lined up (`table-format.ts`) as the caret leaves it or the editor loses
 * focus, so autosave writes it aligned without columns shifting while you
 * type in them. Keep a separate undo step so replacing whole rows
 * cannot erase the undo history of edits inside those rows.
 */

const PARSE_BUDGET_MS = 50;

interface Range {
  from: number;
  to: number;
}

function tableAt(state: EditorState, pos: number): Range | null {
  const tree = ensureSyntaxTree(state, Math.min(state.doc.length, pos + 1), PARSE_BUDGET_MS) ?? syntaxTree(state);
  for (const side of [-1, 1] as const) {
    for (let node: { name: string; from: number; to: number; parent: unknown } | null = tree.resolveInner(pos, side); node; node = node.parent as typeof node) {
      if (node.name === 'Table') return { from: node.from, to: node.to };
    }
  }
  return null;
}

/** Line-by-line changes that line up the table at `range`; empty when it already is. */
export function tidyChanges(state: EditorState, range: Range): ChangeSpec[] {
  const first = state.doc.lineAt(range.from).number;
  const last = state.doc.lineAt(range.to).number;
  const lines = [];
  for (let n = first; n <= last; n++) lines.push(state.doc.line(n));
  const next = formatTable(lines.map((l) => l.text));
  if (!next) return [];
  return lines.flatMap((line, i) => (next[i] === line.text ? [] : [{ from: line.from, to: line.to, insert: next[i]! }]));
}

function tidy(view: EditorView, ranges: readonly Range[]): boolean {
  if (view.state.readOnly) return false;
  const end = frontmatterEnd(view.state.doc);
  const changes = ranges.filter((r) => r.from > end).flatMap((r) => tidyChanges(view.state, r));
  if (!changes.length) return false;
  view.dispatch({ changes, userEvent: 'input.format', annotations: isolateHistory.of('full') });
  return true;
}

/** Every table in the note, lined up now (the palette command); undoable. */
export function tidyAllTables(view: EditorView): boolean {
  const tree = ensureSyntaxTree(view.state, view.state.doc.length, PARSE_BUDGET_MS * 4) ?? syntaxTree(view.state);
  const ranges: Range[] = [];
  tree.iterate({
    enter: (node) => {
      if (node.name !== 'Table') return true;
      ranges.push({ from: node.from, to: node.to });
      return false;
    },
  });
  return tidy(view, ranges) || ranges.length > 0;
}

const onLeave = ViewPlugin.fromClass(
  class {
    /** The table the caret was in at the last update. */
    private current: Range | null = null;

    update(u: ViewUpdate) {
      if (this.current && u.docChanged) {
        this.current = { from: u.changes.mapPos(this.current.from, 1), to: u.changes.mapPos(this.current.to, -1) };
      }
      if (!u.selectionSet && !u.focusChanged && !u.docChanged) return;
      const now = u.view.hasFocus ? tableAt(u.state, u.state.selection.main.head) : null;
      const left = this.current;
      this.current = now;
      if (!left || (now && now.from === left.from)) return;
      const view = u.view;
      // No dispatch inside an update: tidy once this one finishes, finding the table again where it now is.
      queueMicrotask(() => {
        const at = tableAt(view.state, Math.min(left.from, view.state.doc.length));
        const head = view.state.selection.main.head;
        if (at && !(view.hasFocus && head >= at.from && head <= at.to)) tidy(view, [at]);
      });
    }
  },
);

/** The extension and its watcher, following the setting live like Vim mode. */
export function tablePreference(engine: ThemeEngine | null) {
  const slot = new Compartment();
  const enabled = () => engine?.settings()?.formatTables === true;
  let active = enabled();
  return {
    extension: slot.of(active ? onLeave : []),
    watch(view: EditorView) {
      return engine?.subscribe(() => {
        if (active === enabled()) return;
        active = enabled();
        view.dispatch({ effects: slot.reconfigure(active ? onLeave : []) });
      });
    },
  };
}
