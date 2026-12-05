import { useEffect, useRef } from 'react';
import type { FileBuffer } from '../../contracts/buffer-store';
import type { CodeViewProps } from '../../contracts/views';
import { languageFor, monaco, editorOptions } from './monaco';
import { onReveal } from '../view-renderers/reveal';
import { registerUndoRedo } from '../view-renderers/undo-redo';
import { applyReload } from './reload';
import './code-view.css';

/** Cursor and scroll per tab, so switching tabs and back keeps your place. Dropped with the window. */
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState>();

/** Block: code-view (renderer). Monaco bound to one buffer. */
export function CodeView({ path, buffers, onReady, autoFocus = true, viewKey }: CodeViewProps & { onReady?: () => void; autoFocus?: boolean; viewKey?: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const buffer = buffers.get(path);
    if (!host.current || !buffer) return;
    const model = monaco.editor.createModel(buffer.text, languageFor(path));
    model.setEOL(buffer.eol === 'crlf' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
    let isReadOnly = buffer.state === 'readOnly';
    const editor = monaco.editor.create(host.current, { ...editorOptions(), model, readOnly: isReadOnly });
    const guard = { applying: false };
    let minAltVersion = model.getAlternativeVersionId();
    let maxAltVersion = minAltVersion;
    const undoListeners = new Set<() => void>();
    const notifyUndo = () => undoListeners.forEach((fn) => fn());

    const changes = model.onDidChangeContent((e) => {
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
      buffers.edit(path, model.getValue(), 'user');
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
        applyReload(target, event.newContent, guard);
      } else if (event.type === 'changed') {
        isReadOnly = (event.buffer as FileBuffer).state === 'readOnly';
        editor.updateOptions({ readOnly: isReadOnly });
        // Another view of the same buffer edited it (a second pane, a board): this editor follows, keeping its place.
        if (event.buffer.text !== model.getValue()) applyReload(target, event.buffer.text, guard);
        notifyUndo();
      }
    });
    const releaseUndoRedo = registerUndoRedo(viewKey, {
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
    const stopReveal = onReveal(path, (line) => {
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.revealLineInCenter(line);
      editor.focus();
    });
    onReady?.();
    return () => {
      releaseUndoRedo();
      stopReveal();
      const state = editor.saveViewState();
      if (viewKey && state) viewStates.set(viewKey, state);
      unsubscribe();
      changes.dispose();
      editor.dispose();
      model.dispose();
    };
  }, [path, buffers, onReady, autoFocus, viewKey]);

  return <div ref={host} className="code-view" data-testid="code-view" />;
}
