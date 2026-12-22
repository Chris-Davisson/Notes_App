import { linkText, resolveLinkTarget, targetSuffix } from '../../shared/references/resolve';
import { mediaUrl } from '../../contracts/media-protocol';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { hasImageDrop, mayHaveImage } from '../view-renderers/image-drop';
import { cycleInterval, svgFrames } from '../view-renderers/svg-frames';
import { imageDrag } from './image-drag';
import { tablePreference } from './table-tidy';
import { vimPreference } from '../view-renderers/vim';
import { CodeMirrorUndoBudget, codeMirrorHistoryBytes, emptyHistory, unlimitedHistory } from '../view-renderers/undo-budget';
import type { ThemeEngine } from '../theme-engine';
import { acceptCompletion } from '@codemirror/autocomplete';
import { defaultKeymap, historyField, historyKeymap, isolateHistory, indentLess, indentMore, insertNewline, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { Compartment, EditorSelection, EditorState, type Extension, Transaction } from '@codemirror/state';
import { Direction, drawSelection, EditorView, keymap, placeholder } from '@codemirror/view';
import type { LineEnding } from '../../contracts/paths';
import type { RichContext } from '../rich-editor/context';
import { imageUrl, isImagePath, linkTarget, openLink, resolveWiki } from '../rich-editor/context';
import { changeListDepth, setHeading, toggleChecked, toggleQuote, toggleWrap } from './commands';
import { livePreview, refreshLinks } from './live-preview';
import type { PreviewLinks } from './preview';
import { textDiff } from './reload';
import { frontmatterEnd, markdownSyntax } from './syntax';
import { moveCell } from './tables';
import { wordCount, writingPanel } from './writing';
import { wikiCompletion } from './wiki-complete';

/**
 * Block: markdown-view. One CodeMirror editor over one file's text (Phase 8
 * decisions 1, 2, 4): Markdown with the live preview for `.md`, plain
 * wrapped lines for `.txt`. Every local edit goes to `onText` at once, as
 * Code/Raw's does; outside text arrives through `setText` as one minimal
 * change outside undo history, so the caret and undo survive a reload.
 */
export interface MarkdownSurfaceOptions {
  parent: HTMLElement;
  text: string;
  eol: LineEnding;
  kind: 'md' | 'txt';
  /** Inline edits use the reading pane's whole-file undo stack. */
  externalHistory?: boolean;
  previousHistory?: unknown;
  /** Size of `previousHistory` when the caller knows it (a peer pane's estimate); measured otherwise. */
  previousHistoryBytes?: number;
  reportHistory(bytes: number): void;
  engine?: ThemeEngine | null;
  writing?: ThemeEngine | null;
  readOnly: boolean;
  autoFocus: boolean;
  ctx: RichContext;
  onText(text: string): void;
  onFocus?(): void;
  onUpdate?(): void;
}

/** Marks a transaction that applies outside text, so it is not echoed back to the buffer. */
const External = Transaction.userEvent.of('external');

let last: MarkdownSurface | null = null;
/** The surface that last had focus (the palette's commands act on it). */
export const focusedSurface = () => (last && !last.destroyed ? last : null);
const markFocused = (surface: MarkdownSurface | null) => {
  last = surface;
};

// Capture only the immutable history value, never a previous editor or its listeners.
const restoreHistory = (value: unknown) => historyField.init(() => value);

/** A block widget above the caret can throw off CodeMirror's hit test at
 * the edge of a wrapped line. Leave normal navigation to the default keymap. */
function guardLineEnd(view: EditorView): boolean {
  const { doc, selection } = view.state;
  if (selection.ranges.length !== 1 || view.textDirectionAt(selection.main.head) !== Direction.LTR) return false;
  const line = doc.lineAt(selection.main.head);
  const hit = view.moveToLineBoundary(selection.main, true).head;
  if (hit >= line.from && hit <= line.to) return false;
  view.dispatch({ selection: { anchor: line.to }, scrollIntoView: true, userEvent: 'select' });
  return true;
}

export class MarkdownSurface {
  readonly view: EditorView;
  destroyed = false;
  private readonly sharedHistory = new Compartment();
  private readonly undoBudget: CodeMirrorUndoBudget;
  private readonly pendingDrops = new Set<{ pos: number }>();
  private readonly stopVim: (() => void) | undefined;
  private readonly stopTables: (() => void) | undefined;
  private readonly unsubscribeFiles: () => void;

  constructor(private readonly opts: MarkdownSurfaceOptions) {
    const { ctx } = opts;
    this.undoBudget = new CodeMirrorUndoBudget(this.sharedHistory, opts.reportHistory);
    const resolveImagePath = (src: string) => {
      const direct = linkTarget(ctx, src);
      if (direct.type === 'file' && ctx.files.stat(direct.path)?.kind === 'file') return direct.path;
      const suffix = targetSuffix(src);
      const base = src.slice(0, src.length - suffix.length);
      if (!base) return null;
      const wiki = resolveWiki(ctx.files, base);
      return wiki.status === 'resolved' && isImagePath(wiki.path) && ctx.files.stat(wiki.path)?.kind === 'file' ? wiki.path : null;
    };
    const links: PreviewLinks = {
      link(href) {
        const t = linkTarget(ctx, href);
        if (t.type === 'external') return 'external';
        if (t.type === 'file') return ctx.files.stat(t.path) ? 'file' : 'broken';
        return 'none';
      },
      wiki: (value) => resolveWiki(ctx.files, value).status,
      image(src) {
        const direct = imageUrl(ctx, src);
        if (direct) return direct;
        const path = resolveImagePath(src);
        const stat = path ? ctx.files.stat(path) : undefined;
        return path && stat?.kind === 'file' ? mediaUrl(ctx.workspaceId, path, stat.mtimeMs) : null;
      },
      svgSequence(src) {
        const interval = cycleInterval(src);
        if (!interval) return null;
        const path = resolveImagePath(src) ?? resolveLinkTarget(ctx.basePath, src);
        if (!path || !/\.svg$/i.test(path)) return null;
        const list = svgFrames(path, () => ctx.files.files());
        if (list.length < 2) return null;
        return {
          interval,
          frames: list.map((frame) => mediaUrl(ctx.workspaceId, frame, ctx.files.stat(frame)?.mtimeMs)),
        };
      },
    };
    const vim = vimPreference(opts.engine ?? null);
    const tables = tablePreference(opts.kind === 'md' && !opts.readOnly ? opts.engine ?? null : null);
    const extensions: Extension[] = [
      vim.extension,
      tables.extension,
      unlimitedHistory(),
      this.sharedHistory.of(opts.previousHistory ? restoreHistory(opts.previousHistory) : []),
      drawSelection(),
      EditorView.lineWrapping,
      indentUnit.of('  '),
      EditorView.contentAttributes.of({ 'data-testid': 'md-content', spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off' }),
      EditorState.readOnly.of(opts.readOnly),
      EditorView.editable.of(!opts.readOnly),
      EditorView.updateListener.of((u) => {
        this.undoBudget.track(u);
        if (u.docChanged) {
          for (const drop of this.pendingDrops) drop.pos = u.changes.mapPos(drop.pos, 1);
        }
        if (u.focusChanged && u.view.hasFocus) {
          markFocused(this);
          opts.onFocus?.();
        }
        if (u.docChanged && u.transactions.some((t) => t.docChanged && !t.isUserEvent('external'))) opts.onText(u.state.sliceDoc());
        if (u.docChanged || u.transactions.length > 0) opts.onUpdate?.();
      }),
      EditorView.domEventHandlers({ mousedown: (e, view) => this.clickLink(e, view) }),
    ];
    if (opts.writing) extensions.push(wordCount, writingPanel(opts.writing), placeholder('Start writing…'));
    if (opts.eol === 'crlf') extensions.push(EditorState.lineSeparator.of('\r\n'));
    if (opts.kind === 'md') {
      extensions.push(
        EditorView.domEventHandlers({
          dragover: (event) => {
            if (opts.readOnly || !event.dataTransfer || !mayHaveImage(event.dataTransfer)) return false;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
            return true;
          },
          drop: (event, view) => {
            const data = event.dataTransfer;
            if (opts.readOnly || !ctx.files.importImages || !data || !hasImageDrop(data)) return false;
            event.preventDefault();
            event.stopPropagation();
            const drop = { pos: view.posAtCoords({ x: event.clientX, y: event.clientY }, false) };
            this.pendingDrops.add(drop);
            void ctx.files.importImages(data, wsDirname(ctx.basePath)).then((paths) => {
              if (this.destroyed || !paths.length) return;
              const insert = paths.map((path) => {
                const alt = wsBasename(path).replace(/[\\[\]]/g, '\\$&');
                return '![' + alt + '](' + linkText(ctx.basePath, path, '', false) + ')';
              }).join(view.state.lineBreak);
              view.dispatch({ changes: { from: drop.pos, insert }, userEvent: 'input.drop' });
            }).finally(() => this.pendingDrops.delete(drop));
            return true;
          },
        }),
        keymap.of([
          { key: 'End', run: guardLineEnd },
          { mac: 'Cmd-ArrowRight', run: guardLineEnd },
          { key: 'Mod-b', run: toggleWrap('**') },
          { key: 'Mod-i', run: toggleWrap('*') },
          { key: 'Mod-Shift-x', run: toggleWrap('~~') },
          { key: 'Mod-`', run: toggleWrap('`') },
          { key: 'Mod-Enter', run: toggleChecked },
          { key: 'Shift-Enter', run: insertNewline },
          { key: 'Mod-Shift-.', run: toggleQuote },
          ...[0, 1, 2, 3, 4, 5, 6].map((level) => ({ key: `Mod-Alt-${level}`, run: setHeading(level) })),
          { key: 'Tab', run: acceptCompletion },
          { key: 'Tab', run: moveCell(true), shift: moveCell(false) },
          { key: 'Tab', run: changeListDepth(false), shift: changeListDepth(true) },
          { key: 'Tab', run: indentMore, shift: indentLess },
        ]),
        markdownSyntax(),
        livePreview(links),
        imageDrag,
        wikiCompletion({ basePath: ctx.basePath, files: () => ctx.files.files() }),
      );
    }
    if (opts.externalHistory) {
      extensions.push(EditorState.transactionExtender.of(() => ({ annotations: Transaction.addToHistory.of(false) })));
    }
    extensions.push(keymap.of([...historyKeymap, ...defaultKeymap]));
    const state = EditorState.create({ doc: opts.text, extensions });
    // A note opened fresh starts below its frontmatter, so the Properties form shows rather than its source.
    const fm = opts.kind === 'md' ? frontmatterEnd(state.doc) : -1;
    const start = fm >= 0 ? Math.min(state.doc.length, fm + 1) : 0;
    this.view = new EditorView({ parent: opts.parent, state: start ? state.update({ selection: EditorSelection.cursor(start) }).state : state });
    if (opts.previousHistory) {
      this.view.dispatch({ annotations: isolateHistory.of('before') });
      this.undoBudget.reset(opts.previousHistoryBytes ?? codeMirrorHistoryBytes(this.view.state));
      opts.previousHistory = undefined;
    }
    this.stopVim = vim.watch(this.view);
    this.stopTables = tables.watch(this.view);
    // A file that appears or goes changes how links show.
    this.unsubscribeFiles = ctx.files.subscribe(() => {
      if (!this.destroyed) this.view.dispatch({ effects: refreshLinks.of(null) });
    });
    if (opts.autoFocus) this.focus();
  }

  focus() {
    this.view.focus();
    markFocused(this);
  }

  /** The text as it would be written (the file's line endings). */
  text(): string {
    return this.view.state.sliceDoc();
  }

  /** Applies outside text (a reload, another view's edit) as one change, outside undo history. */
  setText(text: string, clearHistory = false): void {
    const { state } = this.view;
    const change = textDiff(state.doc.toString(), text.replace(/\r\n?/g, '\n'));
    const effects = clearHistory ? this.sharedHistory.reconfigure(historyField.init(() => emptyHistory())) : undefined;
    if (!change && !effects) return;
    this.view.dispatch({
      ...(change ? { changes: { from: change.from, to: change.to, insert: change.insert.split('\n').join(state.lineBreak) } } : {}),
      ...(effects ? { effects } : {}),
      annotations: [External, Transaction.addToHistory.of(false)],
    });
    if (clearHistory) this.undoBudget.reset(0);
  }

  /** Puts the caret at the start of a 1-based line and scrolls it to the middle. */
  revealLine(line: number): void {
    const { doc } = this.view.state;
    const at = doc.line(Math.max(1, Math.min(line, doc.lines))).from;
    this.view.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    this.focus();
  }

  place(): { anchor: number; head: number; scrollTop: number } {
    const { anchor, head } = this.view.state.selection.main;
    return { anchor, head, scrollTop: this.view.scrollDOM.scrollTop };
  }

  restorePlace(place: { anchor: number; head: number; scrollTop: number }) {
    const max = this.view.state.doc.length;
    this.view.dispatch({ selection: EditorSelection.range(Math.min(place.anchor, max), Math.min(place.head, max)) });
    this.view.scrollDOM.scrollTop = place.scrollTop;
  }

  /** Runs a command on this editor (the palette's). */
  run(command: (target: EditorView) => boolean): boolean {
    return command(this.view);
  }

  /** Adopt the matching pane's stack after applying its text, without moving this pane's selection. */
  restorePeerHistory(snapshot: unknown, bytes: number) {
    this.view.dispatch({ effects: this.sharedHistory.reconfigure(restoreHistory(snapshot)), annotations: isolateHistory.of('before') });
    this.undoBudget.reset(bytes);
  }

  trimHistory(limit: number) {
    return this.undoBudget.enforce(this.view, limit);
  }

  /** The exact size of the undo history, measured now. */
  historyBytes(): number {
    return codeMirrorHistoryBytes(this.view.state);
  }

  /** The running estimate of the undo history's size, cheap to read on every edit. */
  historyEstimate(): number {
    return this.undoBudget.bytes;
  }

  historySnapshot(): unknown {
    return this.view.state.field(historyField);
  }

  canUndo(): boolean {
    return !this.destroyed && !this.opts.readOnly && undoDepth(this.view.state) > 0;
  }

  canRedo(): boolean {
    return !this.destroyed && !this.opts.readOnly && redoDepth(this.view.state) > 0;
  }

  undo(): boolean {
    if (!this.canUndo()) return false;
    const ok = undo(this.view);
    if (ok) this.focus();
    return ok;
  }

  redo(): boolean {
    if (!this.canRedo()) return false;
    const ok = redo(this.view);
    if (ok) this.focus();
    return ok;
  }

  destroy() {
    this.destroyed = true;
    this.stopVim?.();
    this.stopTables?.();
    this.unsubscribeFiles();
    this.view.destroy();
    if (last === this) markFocused(null);
  }

  /** Mod+click on a link or wikilink opens its target: a workspace file in the active pane, a web or mail link outside the app. */
  private clickLink(e: MouseEvent, view: EditorView): boolean {
    if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false;
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-href], [data-wiki]');
    if (!el || !view.contentDOM.contains(el)) return false;
    const { ctx } = this.opts;
    if (el.dataset.href !== undefined) {
      if (!openLink(ctx, el.dataset.href)) return false;
    } else {
      const r = resolveWiki(ctx.files, el.dataset.wiki ?? '');
      if (r.status !== 'resolved') return false;
      ctx.open(r.path);
    }
    e.preventDefault();
    return true;
  }
}
