import { initVimMode, type VimAdapterInstance } from 'monaco-vim';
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

/** Cursor and scroll per tab, so switching tabs and back keeps your place. Dropped with the window. */
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState>();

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
    const model = monaco.editor.createModel(buffer.text, languageFor(path));
    model.setEOL(buffer.eol === 'crlf' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
    let isReadOnly = buffer.state === 'readOnly';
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
    let minAltVersion = model.getAlternativeVersionId();
    let maxAltVersion = minAltVersion;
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
    const changes = model.onDidChangeContent((e) => {
      formatter.cancel();
      const alt = model.getAlternativeVersionId();
      if (guard.applying) {
        minAltVersion = alt;
        maxAltVersion = alt;
        notifyUndo();
        return;
      }
      if (e.isUndoing) {
        minAltVersion = Math.min(minAltVersion, alt);
      } else if (e.isRedoing) {
        maxAltVersion = Math.max(maxAltVersion, alt);
      } else {
        maxAltVersion = alt;
        if (alt < minAltVersion) minAltVersion = alt;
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
      canUndo: () => !isReadOnly && model.getAlternativeVersionId() > minAltVersion,
      canRedo: () => !isReadOnly && model.getAlternativeVersionId() < maxAltVersion,
      undo: () => {
        if (isReadOnly || model.getAlternativeVersionId() <= minAltVersion) return false;
        editor.trigger('header', 'undo', null);
        editor.focus();
        return true;
      },
      redo: () => {
        if (isReadOnly || model.getAlternativeVersionId() >= maxAltVersion) return false;
        editor.trigger('header', 'redo', null);
        editor.focus();
        return true;
      },
      subscribe: (cb) => {
        undoListeners.add(cb);
        return () => undoListeners.delete(cb);
      },
    });
    const saved = viewKey ? viewStates.get(viewKey) : undefined;
    if (saved) editor.restoreViewState(saved);
    if (autoFocus) editor.focus();
    if (supportsFormatting && buffer.state === 'clean') formatter.run(true);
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
      if (viewKey && state) viewStates.set(viewKey, state);
      unsubscribe();
      changes.dispose();
      stopFocusedEdit();
      editor.dispose();
      model.dispose();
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
