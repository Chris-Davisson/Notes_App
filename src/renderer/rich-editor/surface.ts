import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { history, isHistoryTransaction, redo, redoDepth, undo, undoDepth } from 'prosemirror-history';
import { Fragment, Node as PmNode, Slice } from 'prosemirror-model';
import { type Command as PmCommand, EditorState, Plugin, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import type { MdDefinition, MdFrontmatter, MdRoundTrip } from '../../contracts/md-bridge';
import type { LineEnding, WsPath } from '../../contracts/paths';
import type { BlockSplice, DocJson, RichDocKind, WorkerDoc } from '../../contracts/rich-editor';
import { markdownInputRules, markdownKeymaps, textKeymaps } from './commands';
import { openLink, type RichContext } from './context';
import { nodeViews } from './node-views';
import { schemaFor, topLevel } from './schema';
import { wikiInput } from './wiki-input';
import { request } from './worker-client';
import { behavior } from '../../shared/config';

/** ProseMirror cuts steps only past this depth, so in practice the byte budget decides. */
const UNLIMITED_UNDO_STEPS = 1_000_000_000;
/** ProseMirror's history cuts only when more than this many steps are over its depth. */
const CUT_BATCH = 20;
export const unlimitedHistory = () => history({ depth: UNLIMITED_UNDO_STEPS });

/**
 * The depth to cut an over-budget history of `depth` steps and about `bytes`
 * to, keeping about three quarters of `limit`, assuming steps of similar
 * size. Null when the history fits or the cut would be too small for
 * ProseMirror to make on the next edit.
 */
export function undoCutDepth(depth: number, bytes: number, limit: number): number | null {
  if (bytes <= limit) return null;
  const keep = Math.max(1, Math.floor((depth * limit * 0.75) / bytes));
  return depth + 1 - keep > CUT_BATCH ? keep : null;
}

/**
 * Block: rich-editor. One ProseMirror editor over one text, with md-bridge in
 * the worker (Phase 4 decisions 2–6). The surface does not know where the text
 * lives: the note view binds it to a buffer, a text card to a board node.
 *
 * - Paints from the worker's first parse, read-only until the gate passes.
 * - A local edit schedules a worker save after `saveDebounceMs`; the patched
 *   text goes to `onText`. A whole-file save is held (`onHeld`) until `acceptHeld`.
 * - New text from elsewhere (`setText`) is applied as one transaction of the
 *   changed top-level blocks, outside undo history.
 */
export interface RichHistory {
  state: EditorState;
  bytes: number;
}

export interface SurfaceOptions {
  previousHistory?: RichHistory;
  /** The editor undo budget in bytes; defaults to `editorHistoryMaxBytes`. */
  historyLimit?: () => number;
  onHistory?(text: string, snapshot: RichHistory): void;
  host: HTMLElement;
  kind: RichDocKind;
  /** Worker session key; unique per surface. */
  key: string;
  text: string;
  eol: LineEnding;
  ctx: RichContext;
  saveDebounceMs: number;
  autoFocus: boolean;
  /** Preview a native document until the user chooses how to edit it. */
  readOnly?: boolean;
  /** A save produced new text. */
  onText(text: string): void;
  /** A whole-file save is waiting for the user, or no longer is. */
  onHeld(held: Held | null): void;
  /** The document failed its semantic gate: show Raw instead (Phase 4 decision 3). */
  onGateFailed(detail: string): void;
  onFrontmatter(frontmatter: MdFrontmatter | null): void;
  /** The editor painted for the first time. */
  onPainted(): void;
  onFocusChange?(focused: boolean): void;
  onStateChange?(): void;
}

export interface Held {
  text: string;
  reason: string;
}

const SYNC = 'richSync';

/** Old [from, to) to replace with new [newFrom, newTo), by structural equality of top-level blocks. */
export function blockDiff(a: readonly PmNode[], b: readonly PmNode[]): { from: number; to: number; newFrom: number; newTo: number } | null {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre]!.eq(b[pre]!)) pre++;
  if (pre === a.length && pre === b.length) return null;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf]!.eq(b[b.length - 1 - suf]!)) suf++;
  return { from: pre, to: a.length - suf, newFrom: pre, newTo: b.length - suf };
}

/** The splice that turns `sent`'s top-level blocks into `doc`'s, by node identity (unchanged blocks are shared). */
export function spliceFor(sent: PmNode, doc: PmNode): BlockSplice {
  const a = topLevel(sent);
  const b = topLevel(doc);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  return { from: pre, to: a.length - suf, nodes: b.slice(pre, b.length - suf).map((n) => n.toJSON() as DocJson) };
}

/** A transaction that makes `state`'s document equal `next`, replacing only the changed top-level blocks. */
export function syncTransaction(state: EditorState, next: PmNode): Transaction | null {
  const a = topLevel(state.doc);
  const b = topLevel(next);
  const d = blockDiff(a, b);
  if (!d) return null;
  let from = 0;
  for (let i = 0; i < d.from; i++) from += a[i]!.nodeSize;
  let to = from;
  for (let i = d.from; i < d.to; i++) to += a[i]!.nodeSize;
  const tr = state.tr.replaceWith(from, to, Fragment.fromArray(b.slice(d.newFrom, d.newTo)));
  return tr.setMeta(SYNC, true).setMeta('addToHistory', false);
}

/** An empty document has nowhere for the caret: the editor shows one empty paragraph, which is saved only once typed into. */
function withCaretRoom(doc: PmNode): PmNode {
  const paragraph = doc.type.schema.nodes.paragraph;
  return doc.childCount === 0 && paragraph ? doc.type.create(null, paragraph.create()) : doc;
}

const MARKDOWNISH = /[*_`#>[\]|~]|^\s*(?:[-+]|\d+\.)\s|\n/m;

/** The rich editor that last had focus: palette commands act on it (the palette's own input has focus while it is open). */
let lastFocused: RichSurface | null = null;
export const focusedSurface = (): RichSurface | null => lastFocused;
const remember = (surface: RichSurface) => {
  lastFocused = surface;
};

export class RichSurface {
  private view: EditorView | null = null;
  private definitions: Record<string, MdDefinition> = {};
  /** The document the worker's session mirrors. */
  private sent: PmNode | null = null;
  /** The text the worker's session is on: what this surface last produced or was given. */
  private text: string;
  private eol: LineEnding;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;
  private dirty = false;
  private syncing = false;
  private held: Held | null = null;
  private gated = false;
  private destroyed = false;
  /** Estimated undo size: what local edits added, scaled down when steps are cut. */
  private historyBytes = 0;
  /** Unlimited until the byte budget asks for a cut; see `budgetHistory`. */
  private historyPlugin = unlimitedHistory();
  private cutting: { from: number; to: number } | null = null;
  /** Text that arrived while a sync or save was running; applied after it. */
  private queued: { text: string; eol: LineEnding } | null = null;

  constructor(private readonly o: SurfaceOptions) {
    this.text = o.text;
    this.eol = o.eol;
    o.ctx.definitions = () => this.definitions;
  }

  async start(): Promise<void> {
    performance.mark('rich:open');
    const res = await request({ op: 'open', key: this.o.key, kind: this.o.kind, text: this.o.text, eol: this.o.eol });
    if (this.destroyed) return;
    performance.mark('rich:parsed');
    this.mount(res);
    performance.mark('rich:mounted');
    this.o.onPainted();
    const gate = await request({ op: 'gate', key: this.o.key });
    if (this.destroyed) return;
    this.applyGate(gate.roundTrip);
  }

  private applyGate(roundTrip: MdRoundTrip) {
    if (!roundTrip.ok) {
      this.gated = false;
      this.view?.setProps({ editable: () => false });
      this.o.onStateChange?.();
      this.o.onGateFailed(roundTrip.detail);
      return;
    }
    const first = !this.gated;
    this.gated = true;
    this.view?.setProps({ editable: () => !this.o.readOnly });
    this.o.onStateChange?.();
    // Focus waits for the gate: a read-only editor cannot take the caret (`enterCardRich` counts until it has it).
    if (first && this.o.autoFocus && !this.o.readOnly) this.view?.focus();
  }

  private plugins(): Plugin[] {
    const schema = schemaFor(this.o.kind);
    const guard = new Plugin({
      // While new text is being applied, local edits would be overwritten by it: hold them off.
      filterTransaction: (tr) => (!this.syncing && !this.o.readOnly) || !tr.docChanged || tr.getMeta(SYNC) === true,
    });
    if (this.o.kind === 'txt') return [guard, this.historyPlugin, ...textKeymaps()];
    return [guard, wikiInput(this.o.ctx), markdownInputRules(schema), ...markdownKeymaps(schema), this.historyPlugin, dropCursor(), gapCursor()];
  }

  private mount(res: WorkerDoc) {
    const schema = schemaFor(this.o.kind);
    this.definitions = res.definitions;
    this.o.onFrontmatter(res.frontmatter);
    const doc = PmNode.fromJSON(schema, res.doc);
    this.sent = doc;
    const ctx = this.o.ctx;
    const initial = withCaretRoom(doc);
    const previous = this.o.previousHistory;
    const plugins = this.plugins();
    const restore = previous?.state.doc.eq(initial);
    if (restore) this.historyBytes = previous!.bytes;
    this.view = new EditorView(this.o.host, {
      state: restore ? previous!.state.reconfigure({ plugins }) : EditorState.create({ doc: initial, plugins }),
      editable: () => this.gated && !this.o.readOnly,
      nodeViews: this.o.kind === 'md' ? nodeViews(ctx) : {},
      attributes: { class: `rich-doc rich-doc--${this.o.kind}`, spellcheck: 'true', 'data-testid': 'rich-editor' },
      dispatchTransaction: (tr) => this.dispatch(tr),
      handleDOMEvents: {
        focus: () => {
          remember(this);
          this.o.onFocusChange?.(true);
          return false;
        },
        blur: () => {
          this.o.onFocusChange?.(false);
          // Leaving the editor pushes typing into the text at once, so another view sees it.
          void this.flush();
          return false;
        },
        mousedown: (_view, event) => {
          if (!(event.metaKey || event.ctrlKey) || event.button !== 0) return false;
          const el = (event.target as HTMLElement).closest('.rich-link, .rich-wikilink');
          if (!el) return false;
          event.preventDefault();
          this.openElement(el as HTMLElement);
          return true;
        },
      },
      handlePaste: (view, event) => this.paste(view, event),
    });
  }

  private openElement(el: HTMLElement) {
    const ctx = this.o.ctx;
    if (el.classList.contains('rich-wikilink')) {
      const path = el.dataset.path as WsPath | undefined;
      if (path && ctx.files.stat(path)) ctx.open(path);
      return;
    }
    const ref = el.dataset.ref;
    const href = el.dataset.href || (ref ? this.definitions[ref]?.url : '') || '';
    openLink(ctx, href);
  }

  /** Markdown pasted as plain text becomes formatting (VISION §1 goal 2); HTML paste uses the schema's parse rules. */
  private paste(view: EditorView, event: ClipboardEvent): boolean {
    if (this.o.kind !== 'md' || !event.clipboardData) return false;
    if (event.clipboardData.types.includes('text/html')) return false;
    const text = event.clipboardData.getData('text/plain');
    if (!text || !MARKDOWNISH.test(text) || view.state.selection.$from.parent.type.spec.code) return false;
    event.preventDefault();
    const at = view.state.doc;
    const { from, to } = view.state.selection;
    void request({ op: 'parse', text }).then(
      (res) => {
        if (!this.view || this.destroyed) return;
        const parsed = PmNode.fromJSON(schemaFor('md'), res.doc);
        const slice = parsed.childCount === 1 && parsed.firstChild!.isTextblock ? new Slice(parsed.content, 1, 1) : Slice.maxOpen(parsed.content);
        const state = this.view.state;
        const tr = state.doc === at ? state.tr.replaceRange(from, to, slice) : state.tr.replaceSelection(slice);
        this.view.dispatch(tr.scrollIntoView());
      },
      () => this.view?.dispatch(this.view.state.tr.insertText(text)),
    );
    return true;
  }

  private dispatch(tr: Transaction) {
    const view = this.view;
    if (!view) return;
    view.updateState(view.state.apply(tr));
    this.o.onStateChange?.();
    if (!tr.docChanged || tr.getMeta(SYNC)) return;
    if (!isHistoryTransaction(tr) && tr.getMeta('addToHistory') !== false) {
      for (const step of tr.steps) this.historyBytes += 2 * JSON.stringify(step.toJSON()).length;
      this.historyBytes += 2 * Math.max(0, tr.before.content.size - tr.doc.content.size);
    }
    this.budgetHistory();
    this.dirty = true;
    this.schedule();
  }

  /**
   * Keeps undo under the editor undo budget instead of a step count. Once
   * the estimate passes the budget, the history plugin is swapped for one
   * whose depth keeps about three quarters of the budget's worth of steps;
   * ProseMirror cuts the oldest steps on the next edit, after which the
   * unlimited plugin returns. Swapping a plugin with the same key keeps the
   * history itself. ProseMirror cuts only more than `CUT_BATCH` steps at a
   * time, so a history of a few very large steps can stay over the budget.
   */
  private budgetHistory() {
    const view = this.view;
    if (!view) return;
    const depth = undoDepth(view.state);
    if (this.cutting) {
      if (depth > this.cutting.to + 1) return;
      this.historyBytes = Math.round((this.historyBytes * depth) / Math.max(1, this.cutting.from));
      this.cutting = null;
      this.swapHistory(unlimitedHistory());
      return;
    }
    const keep = undoCutDepth(depth, this.historyBytes, this.o.historyLimit?.() ?? behavior('editorHistoryMaxBytes'));
    if (keep === null) return;
    this.cutting = { from: depth, to: keep };
    this.swapHistory(history({ depth: keep }));
  }

  private swapHistory(plugin: Plugin) {
    const view = this.view!;
    const old = this.historyPlugin;
    this.historyPlugin = plugin;
    view.updateState(view.state.reconfigure({ plugins: view.state.plugins.map((p) => (p === old ? plugin : p)) }));
  }

  private schedule() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save();
    }, this.o.saveDebounceMs);
  }

  /** True while local edits have not reached `onText` (`PendingEdits`). */
  pending(): boolean {
    return this.dirty || this.saving !== null;
  }

  heldSave(): Held | null {
    return this.held;
  }

  private save(): Promise<void> {
    if (this.saving) return this.saving.then(() => (this.dirty ? this.save() : undefined));
    if (!this.dirty || !this.view || !this.sent) return Promise.resolve();
    const doc = this.view.state.doc;
    const splice = spliceFor(this.sent, doc);
    this.sent = doc;
    this.dirty = false;
    this.saving = request({ op: 'save', key: this.o.key, splice }).then(
      ({ save }) => {
        this.saving = null;
        if (this.destroyed) return;
        if (save.mode === 'wholeFile') {
          this.held = { text: save.text, reason: save.reason };
          this.o.onHeld(this.held);
        } else {
          if (this.held) {
            this.held = null;
            this.o.onHeld(null);
          }
          this.text = save.text;
          this.o.onText(save.text);
        }
        this.drainQueued();
      },
      (error: unknown) => {
        this.saving = null;
        this.dirty = true;
        console.error('rich-editor: save failed', error);
      },
    );
    return this.saving;
  }

  /** Pushes pending edits to `onText` now. A held whole-file save stays held. */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    await this.save();
  }

  /** The user chose *Save anyway*. */
  async acceptHeld(): Promise<void> {
    const held = this.held;
    if (!held) return;
    await request({ op: 'accept', key: this.o.key });
    this.held = null;
    this.o.onHeld(null);
    this.text = held.text;
    this.o.onText(held.text);
  }

  /** *Keep editing*: the bar goes; the next edit tries a patch again. */
  dismissHeld(): void {
    if (!this.held) return;
    this.held = null;
    this.o.onHeld(null);
  }

  /** New text from elsewhere (another view, an external reload). */
  setText(text: string, eol: LineEnding): void {
    if (text === this.text) return;
    if (this.pending() || this.syncing) {
      this.queued = { text, eol };
      return;
    }
    void this.sync(text, eol);
  }

  private drainQueued() {
    const q = this.queued;
    this.queued = null;
    if (q && !this.pending() && !this.syncing && q.text !== this.text) void this.sync(q.text, q.eol);
  }

  private async sync(text: string, eol: LineEnding): Promise<void> {
    this.syncing = true;
    this.text = text;
    this.eol = eol;
    try {
      const res = await request({ op: 'sync', key: this.o.key, text, eol });
      if (this.destroyed || !this.view) return;
      this.definitions = res.definitions;
      this.o.onFrontmatter(res.frontmatter);
      const next = PmNode.fromJSON(schemaFor(this.o.kind), res.doc);
      const tr = syncTransaction(this.view.state, withCaretRoom(next));
      if (tr) this.view.dispatch(tr);
      // The worker mirrors `next`; the editor's own blocks equal it, so later splices can compare by identity.
      this.sent = next.childCount === 0 ? next : this.view.state.doc;
      if (this.held) this.dismissHeld();
      this.applyGate(res.roundTrip);
    } finally {
      this.syncing = false;
    }
    this.drainQueued();
  }

  /** Runs a ProseMirror command on this editor (palette commands); false when it does not apply. */
  run(command: PmCommand): boolean {
    const view = this.view;
    if (!view || !view.editable) return false;
    const ok = command(view.state, view.dispatch, view);
    if (ok) view.focus();
    return ok;
  }

  can(command: PmCommand): boolean {
    const view = this.view;
    return !!view && view.editable && command(view.state, undefined, view);
  }

  canUndo(): boolean {
    const view = this.view;
    return !!view && !this.destroyed && this.gated && undoDepth(view.state) > 0;
  }

  canRedo(): boolean {
    const view = this.view;
    return !!view && !this.destroyed && this.gated && redoDepth(view.state) > 0;
  }

  undo(): boolean {
    return this.run(undo);
  }

  redo(): boolean {
    return this.run(redo);
  }

  focus(): void {
    this.view?.focus();
  }

  /** For probes and tests: the editor's view. */
  editorView(): EditorView | null {
    return this.view;
  }

  /** Flushes pending edits, then tears down. A held whole-file save is left to the caller (`heldSave`). */
  async close(): Promise<void> {
    try {
      await this.flush();
      if (this.view && this.o.onHistory && !this.held && !this.syncing && (this.canUndo() || this.canRedo())) {
        // Keep only document state and the history plugin, dropping the view's callbacks.
        const state = this.view.state.reconfigure({ plugins: [unlimitedHistory()] });
        this.o.onHistory(this.text, { state, bytes: this.historyBytes });
      }
    } finally {
      this.destroy();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (lastFocused === this) lastFocused = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.view?.destroy();
    this.view = null;
    void request({ op: 'close', key: this.o.key }).catch(() => {});
  }
}
