import { editorHistory, historySlot } from '../buffer-store/editor-history';
import { CodeMirrorUndoBudget, codeMirrorHistoryBytes, emptyHistory, unlimitedHistory } from '../view-renderers/undo-budget';
import { ThemeContext } from '../theme-engine/context';
import { vimPreference } from '../view-renderers/vim';
import { useContext, useEffect, useRef } from 'react';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { tags } from '@lezer/highlight';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { defaultKeymap, historyField, historyKeymap, indentWithTab, undo, redo, undoDepth, redoDepth } from '@codemirror/commands';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import type { CodeViewProps } from '../../contracts/views';
import { onReveal } from '../view-renderers/reveal';
import { registerUndoRedo } from '../view-renderers/undo-redo';
import { sourceFormatter } from './formatter';
import { parserFor } from './source';
import './code-view.css';

const histories = historySlot<unknown>('fallback');
const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.bool, tags.null], color: 'var(--color-canvas-6)' },
  { tag: [tags.propertyName, tags.typeName, tags.tagName], color: 'var(--color-accent)' },
  { tag: [tags.string, tags.regexp], color: 'var(--color-success)' },
  { tag: [tags.number, tags.unit], color: 'var(--color-warning)' },
  { tag: tags.comment, color: 'var(--color-text-muted)', fontStyle: 'italic' },
]);

function language(path: string) {
  switch (parserFor(path)) {
    case 'json': return json();
    case 'css': case 'scss': case 'less': return css();
    case 'babel': case 'typescript': return javascript({ typescript: parserFor(path) === 'typescript', jsx: /[jt]sx$/i.test(path) });
    default: return [];
  }
}

/** Independent of Monaco and its lazy chunk. Use the same live buffer even if the primary editor cannot mount. */
export default function SourceFallback({ path, buffers, viewKey, autoFocus, onReady }: CodeViewProps & { viewKey: string; autoFocus: boolean; onReady?(): void }) {
  const engine = useContext(ThemeContext);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const buffer = buffers.get(path);
    if (!buffer || !host.current) return;
    const readOnly = buffer.state === 'readOnly';
    const listeners = new Set<() => void>();
    let previewSource: string | null = null;
    const vim = vimPreference(engine);
    const previous = readOnly ? undefined : histories.take(buffers, path, buffer.text);
    const undoSlot = new Compartment();
    const budget = editorHistory(buffers).track(path, limit => undoBudget.enforce(view, limit));
    const undoBudget = new CodeMirrorUndoBudget(undoSlot, budget.update);
    const view: EditorView = new EditorView({
      parent: host.current,
      doc: buffer.text,
      extensions: [
        vim.extension,
        EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
        EditorState.lineSeparator.of(buffer.eol === 'crlf' ? '\r\n' : '\n'),
        unlimitedHistory(), undoSlot.of(previous ? historyField.init(() => previous) : []), lineNumbers(), EditorView.lineWrapping, language(path), syntaxHighlighting(highlight),
        keymap.of([...historyKeymap, ...defaultKeymap, indentWithTab, {
          key: 'Shift-Alt-f', run: () => { formatter.run(false); return true; },
        }]),
        EditorView.updateListener.of((update) => {
          undoBudget.track(update);
          listeners.forEach((listener) => listener());
          if (!update.docChanged) return;
          formatter.cancel();
          if (!update.transactions.some((tr) => tr.isUserEvent('external'))) {
            previewSource = null;
            buffers.edit(path, update.state.sliceDoc(), 'user');
          }
        }),
      ],
    });
    const stopVim = vim.watch(view);
    if (previous) undoBudget.reset(codeMirrorHistoryBytes(view.state));
    const formatter = sourceFormatter(path, () => view.state.sliceDoc(), (text, preview) => {
      if (readOnly) return;
      previewSource = preview ? buffer.text : null;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, userEvent: preview ? 'external' : 'format' });
    });
    if (!previous && buffer.state === 'clean') formatter.run(true);
    const unsubscribe = buffers.subscribe(path, (event) => {
      const text = event.type === 'reloaded' ? event.newContent : event.type === 'changed' ? event.buffer.text : null;
      if (text === null || text === previewSource || (event.type !== 'reloaded' && text === view.state.sliceDoc())) return;
      previewSource = null;
      view.dispatch({
        ...(text !== view.state.sliceDoc() ? { changes: { from: 0, to: view.state.doc.length, insert: text } } : {}),
        effects: undoSlot.reconfigure(historyField.init(() => emptyHistory())),
        userEvent: 'external',
        annotations: Transaction.addToHistory.of(false),
      });
      undoBudget.reset(0);
    });
    const stopUndo = registerUndoRedo(viewKey, {
      focus: () => view.focus(),
      undo: () => undo(view), redo: () => redo(view),
      canUndo: () => undoDepth(view.state) > 0, canRedo: () => redoDepth(view.state) > 0,
      subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    });
    const stopReveal = onReveal(path, (line) => {
      formatter.cancel();
      const anchor = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, line))).from;
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
    });
    if (autoFocus) view.focus();
    onReady?.();
    return () => {
      if (budget.release() && !readOnly && previewSource === null && (undoDepth(view.state) || redoDepth(view.state))) {
        histories.save(buffers, path, view.state.sliceDoc(), view.state.field(historyField), codeMirrorHistoryBytes(view.state));
      }
      formatter.cancel();
      unsubscribe();
      stopUndo();
      stopReveal();
      stopVim?.();
      view.destroy();
    };
  }, [path, buffers, viewKey, onReady, engine]);
  return <div ref={host} className="code-view code-fallback" data-testid="code-fallback" />;
}
