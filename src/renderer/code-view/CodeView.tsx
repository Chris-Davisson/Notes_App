import { initVimMode, type VimAdapterInstance } from 'monaco-vim';
import { editorHistory, historySlot } from '../buffer-store/editor-history';
import { ThemeContext } from '../theme-engine/context';
import { writingStatus } from '../view-renderers/writing-status';
import { countWords } from '../view-renderers/count-words';
import { useContext, useEffect, useRef, useState } from 'react';
import type { FileBuffer } from '../../contracts/buffer-store';
import type { CodeViewProps } from '../../contracts/views';
import { hasSourceBackup } from '../view-renderers/rules';
import { languageFor, monaco, editorOptions } from './monaco';
import { onReveal } from '../view-renderers/reveal';
import { registerFocusedEdit, registerUndoRedo } from '../view-renderers/undo-redo';
import { sourceFormatter } from './formatter';
import { parserFor } from './source';
import { applyReload } from './reload';
import './code-view.css';

// Monaco owns the undo stack on its model. Keep edited note models across
// tab switches, but never retain the editor, its DOM, or another workspace.
type NoteModels = Map<CodeViewProps['path'], monaco.editor.ITextModel>;
const sessions = new WeakMap<CodeViewProps['buffers'], NoteModels>();
const inactive = historySlot<monaco.editor.ITextModel>('monaco', model => model.dispose());
const editBytes = new WeakMap<monaco.editor.ITextModel, number>();
const tracking = new WeakMap<monaco.editor.ITextModel, () => boolean>();

// One listener per model, including models shared by split panes and entered cards.
function trackModel(model: monaco.editor.ITextModel, buffers: CodeViewProps['buffers'], path: CodeViewProps['path']) {
  if (tracking.has(model)) return;
  const budget = editorHistory(buffers).track(path, () => {
    // Monaco exposes only whole-stack reset. Preserve the text and each attached view.
    const views = monaco.editor.getEditors().filter(e => e.getModel() === model).map(e => [e, e.saveViewState()] as const);
    model.setValue(model.getValue());
    for (const [editor, state] of views) if (state) editor.restoreViewState(state);
    return 0;
  });
  budget.update(editBytes.get(model) ?? 0);
  const changes = model.onDidChangeContent(event => {
    if (event.isFlush) editBytes.delete(model);
    else if (!event.isUndoing && !event.isRedoing) {
      const size = event.changes.reduce((n, change) => n + 64 + 2 * (change.rangeLength + change.text.length), 0);
      editBytes.set(model, (editBytes.get(model) ?? 0) + size);
    }
    budget.update(editBytes.get(model) ?? 0);
  });
  tracking.set(model, () => {
    changes.dispose();
    tracking.delete(model);
    return budget.release();
  });
}

function noteModels(buffers: CodeViewProps['buffers']): NoteModels {
  const existing = sessions.get(buffers);
  if (existing) return existing;
  const models: NoteModels = new Map();
  sessions.set(buffers, models);
  buffers.lifetime.addEventListener('abort', () => {
    for (const model of models.values()) if (!model.isAttachedToEditor()) model.dispose();
    models.clear();
    sessions.delete(buffers);
  }, { once: true });
  return models;
}

/** Block: code-view (renderer). Monaco bound to one buffer. */
export function CodeView({ path, buffers, onReady, autoFocus = true, viewKey }: CodeViewProps & { onReady?: () => void; autoFocus?: boolean; viewKey?: string }) {
  const engine = useContext(ThemeContext);
  const vimStatus = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);

  const [paintFailed, setPaintFailed] = useState(false);

  useEffect(() => {
    const buffer = buffers.get(path);
    if (!host.current || !buffer) return;
    let isReadOnly = buffer.state === 'readOnly';
    const models = !isReadOnly ? noteModels(buffers) : undefined;
    const previous = models && (models.get(path) ?? inactive.take(buffers, path, buffer.text));
    const eol = buffer.eol === 'crlf' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF;
    const reuse = previous && previous.getValue() === buffer.text && previous.getEndOfLineSequence() === eol;
    if (previous && !reuse && !previous.isAttachedToEditor()) previous.dispose();
    const model = reuse ? previous : monaco.editor.createModel(buffer.text, languageFor(path));
    if (!reuse) model.setEOL(eol);
    models?.set(path, model);
    if (models) trackModel(model, buffers, path);
    const editor = monaco.editor.create(host.current, { ...editorOptions(), model, readOnly: isReadOnly });
    const stopFocusedEdit = registerFocusedEdit((action) => {
      if (!editor.hasTextFocus()) return false;
      if (!isReadOnly) editor.trigger('menu', action, null);
      return true;
    });
    let vim: VimAdapterInstance | undefined;
    const updateVim = () => {
      const enabled = engine?.settings()?.vimKeybindings === true;
      if (enabled === !!vim) return;
      if (enabled) vim = initVimMode(editor, vimStatus.current);
      else {
        vim?.dispose();
        vim = undefined;
      }
    };
    updateVim();
    const stopVim = engine?.subscribe(updateVim);
    const guard = { applying: false };
    const undoListeners = new Set<() => void>();
    const notifyUndo = () => undoListeners.forEach((fn) => fn());

    // Formatting on open is a view-only undo step until the user edits or explicitly formats.
    let applyingPreview = false;
    let previewSource: string | null = null;
    const formatter = sourceFormatter(path, () => model.getValue(), (text, preview) => {
      if (isReadOnly) return;
      if (text === model.getValue()) {
        if (!preview && previewSource !== null) {
          previewSource = null;
          buffers.edit(path, text, 'user');
        }
        return;
      }
      if (preview) previewSource = buffer.text;
      editor.pushUndoStop();
      applyingPreview = preview;
      try {
        editor.executeEdits(preview ? 'preview' : 'format', [{ range: model.getFullModelRange(), text }], editor.getSelections() ?? undefined);
      } finally {
        applyingPreview = false;
      }
      editor.pushUndoStop();
    });
    const supportsFormatting = !!viewKey && !!parserFor(path);
    if (supportsFormatting) {
      editor.addAction({
        id: 'notes.format', label: 'Format Document', contextMenuGroupId: '1_modification',
        keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF],
        run: () => formatter.run(false),
      });
    }
    const changes = model.onDidChangeContent((event) => {
      formatter.cancel();
      if (guard.applying || event.isFlush) {
        notifyUndo();
        return;
      }
      if (!applyingPreview) {
        previewSource = null;
        buffers.edit(path, model.getValue(), 'user');
      }
      notifyUndo();
    });
    const target = {
      saveViewState: () => editor.saveViewState(),
      restoreViewState: (s: monaco.editor.ICodeEditorViewState | null) => s && editor.restoreViewState(s),
      setValue: (t: string) => model.setValue(t),
      getValue: () => model.getValue(),
    };
    const unsubscribe = buffers.subscribe(path, (event) => {
      if (event.type === 'reloaded') {
        previewSource = null;
        formatter.cancel();
        applyReload(target, event.newContent, guard);
      } else if (event.type === 'changed') {
        isReadOnly = (event.buffer as FileBuffer).state === 'readOnly';
        editor.updateOptions({ readOnly: isReadOnly });
        // Another view of the same buffer edited it (a second pane, a board): this editor follows, keeping its place.
        if (event.buffer.text !== previewSource && event.buffer.text !== model.getValue()) {
          previewSource = null;
          applyReload(target, event.buffer.text, guard);
        }
        notifyUndo();
      }
    });
    const releaseUndoRedo = registerUndoRedo(viewKey, {
      focus: () => editor.focus(),
      canUndo: () => !isReadOnly && model.canUndo(),
      canRedo: () => !isReadOnly && model.canRedo(),
      undo: () => {
        if (isReadOnly || !model.canUndo()) return false;
        editor.trigger('header', 'undo', null);
        editor.focus();
        return true;
      },
      redo: () => {
        if (isReadOnly || !model.canRedo()) return false;
        editor.trigger('header', 'redo', null);
        editor.focus();
        return true;
      },
      subscribe: (cb) => {
        undoListeners.add(cb);
        return () => undoListeners.delete(cb);
      },
    });
    const saved = viewKey ? editorHistory(buffers).codePlaces.get(viewKey) : undefined;
    if (saved) editor.restoreViewState(saved);
    if (autoFocus) editor.focus();
    if (!reuse && supportsFormatting && buffer.state === 'clean') formatter.run(true);
    const stopReveal = onReveal(path, (line) => {
      formatter.cancel();
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.revealLineInCenter(line);
      editor.focus();
    });
    const selected = () => (editor.getSelections() ?? []).filter((range) => !range.isEmpty()).map((range) => model.getValueInRange(range));
    const status = footer.current && writingStatus(footer.current, engine, () => {
      const parts = selected();
      return parts.length ? parts : [model.getValue()];
    });
    let total = 0;
    const render = (changed: boolean) => {
      if (!status) return;
      if (changed) total = countWords(model.getValue());
      const parts = selected();
      const pos = editor.getPosition()!;
      status.render(total, parts.length ? parts.reduce((n, text) => n + countWords(text), 0) : null, pos.lineNumber, pos.column, changed);
    };
    render(true);
    const cursor = status && editor.onDidChangeCursorSelection(() => render(false));
    const content = status && model.onDidChangeContent(() => render(true));
    // A pane can be hidden while switching views. Check only the first
    // visible layout, then let the pane boundary recover a silent blank mount.
    const element = host.current;
    const observer = viewKey && hasSourceBackup(path) ? new ResizeObserver(() => {
      if (!element.clientWidth || !element.clientHeight) return;
      observer?.disconnect();
      try {
        editor.layout();
        editor.render(true);
        if (!element.querySelector('.view-line')?.getClientRects().length) setPaintFailed(true);
      } catch {
        setPaintFailed(true);
      }
    }) : undefined;
    observer?.observe(element);
    onReady?.();
    return () => {
      formatter.cancel();
      observer?.disconnect();
      stopVim?.();
      vim?.dispose();
      cursor?.dispose();
      content?.dispose();
      status?.destroy();
      releaseUndoRedo();
      stopReveal();
      const state = editor.saveViewState();
      if (viewKey && state) editorHistory(buffers).codePlaces.set(viewKey, state);
      unsubscribe();
      changes.dispose();
      stopFocusedEdit();
      editor.dispose();
      if (model.isAttachedToEditor()) return;
      const retain = tracking.get(model)?.();
      if (!models || models.get(path) !== model || buffers.lifetime.aborted) {
        model.dispose();
        return;
      }
      models.delete(path);
      if (!retain || previewSource !== null || isReadOnly || (!model.canUndo() && !model.canRedo())) {
        model.dispose();
        return;
      }
      model.pushStackElement();
      inactive.save(buffers, path, model.getValue(), model, 4096 + model.getValueLength() * 2 + (editBytes.get(model) ?? 0));
    };
    // autoFocus applies only on mount. Moving focus to the tree must preserve Monaco's model.
  }, [path, buffers, onReady, viewKey, engine]);

  if (paintFailed) throw new Error('Source editor did not render a line');
  return (
    <div className="code-writing">
      <div ref={host} className="code-view" data-testid="code-view" />
      <div className="code-vim-status" ref={vimStatus} />
      {viewKey && /\.(txt|md|markdown|mdx)$/i.test(path) && <div ref={footer} />}
    </div>
  );
}
