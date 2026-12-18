import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';

/**
 * Block: view-renderers. Per-tab undo/redo bridge (VISION Clarification 8):
 * each mounted editor or studio registers its session undo/redo controller
 * under `viewKey` (`tab.id`), so the pane header buttons and Command Palette
 * reflect live `canUndo`/`canRedo` state and trigger the active view's stack.
 */
export interface UndoRedoController {
  /** Focus an already mounted editor without rebuilding its text model or edit history. */
  focus?(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): boolean;
  redo(): boolean;
  subscribe(listener: () => void): () => void;
}

export interface UndoRedoSnapshot {
  readonly available: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

const NONE: UndoRedoSnapshot = Object.freeze({ available: false, canUndo: false, canRedo: false });
const IDLE: UndoRedoSnapshot = Object.freeze({ available: true, canUndo: false, canRedo: false });
const UNDO_ONLY: UndoRedoSnapshot = Object.freeze({ available: true, canUndo: true, canRedo: false });
const REDO_ONLY: UndoRedoSnapshot = Object.freeze({ available: true, canUndo: false, canRedo: true });
const BOTH: UndoRedoSnapshot = Object.freeze({ available: true, canUndo: true, canRedo: true });

const controllers = new Map<string, UndoRedoController>();
const watchers = new Map<string, Set<() => void>>();
const focusedEditHandlers = new Set<(action: 'undo' | 'redo') => boolean>();

/** Lets lazy editors mounted outside a tab (e.g. a board code card) answer native Edit menu Undo/Redo. */
export function registerFocusedEdit(handler: (action: 'undo' | 'redo') => boolean): () => void {
  focusedEditHandlers.add(handler);
  return () => focusedEditHandlers.delete(handler);
}

export function dispatchFocusedEdit(action: 'undo' | 'redo'): boolean {
  for (const handler of focusedEditHandlers) {
    if (handler(action)) return true;
  }
  return false;
}

function emitKey(viewKey: string): void {
  for (const fn of watchers.get(viewKey) ?? []) fn();
}

export function registerUndoRedo(viewKey: string | undefined, controller: UndoRedoController): () => void {
  if (!viewKey) return () => {};
  controllers.set(viewKey, controller);
  const unsub = controller.subscribe(() => emitKey(viewKey));
  emitKey(viewKey);
  return () => {
    unsub();
    if (controllers.get(viewKey) === controller) {
      controllers.delete(viewKey);
      emitKey(viewKey);
    }
  };
}

export function getUndoRedo(viewKey: string | undefined): UndoRedoController | undefined {
  return viewKey ? controllers.get(viewKey) : undefined;
}

export function snapshotUndoRedo(viewKey: string | undefined): UndoRedoSnapshot {
  const c = viewKey ? controllers.get(viewKey) : undefined;
  if (!c) return NONE;
  const u = c.canUndo();
  const r = c.canRedo();
  return u && r ? BOTH : u ? UNDO_ONLY : r ? REDO_ONLY : IDLE;
}

function subscribeKey(viewKey: string | undefined, listener: () => void): () => void {
  if (!viewKey) return () => {};
  let set = watchers.get(viewKey);
  if (!set) watchers.set(viewKey, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0 && watchers.get(viewKey) === set) watchers.delete(viewKey);
  };
}

export function useUndoRedo(viewKey: string | undefined): UndoRedoSnapshot {
  const subscribe = useCallback((cb: () => void) => subscribeKey(viewKey, cb), [viewKey]);
  const getSnap = useCallback(() => snapshotUndoRedo(viewKey), [viewKey]);
  return useSyncExternalStore(subscribe, getSnap);
}

const MAX_STUDIO_STEPS = 100;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
}

/**
 * Session undo/redo stack for structured buffer studios (Spreadsheet, JSON/GeoJSON,
 * Jupyter Notebook). Coalesces rapid bursts within `autosaveDebounceMs` and
 * clears on external reload (VISION Clarification 8).
 */
export function useBufferUndoRedo(path: WsPath, buffers: BufferStore, viewKey?: string) {
  const stackRef = useRef<{ past: string[]; future: string[]; lastEditAt: number }>({
    past: [],
    future: [],
    lastEditAt: -Infinity,
  });
  const subsRef = useRef(new Set<() => void>());
  const [, bump] = useState(0);

  const notify = useCallback(() => {
    bump((n) => n + 1);
    for (const fn of subsRef.current) fn();
  }, []);

  useEffect(() => {
    stackRef.current = { past: [], future: [], lastEditAt: -Infinity };
    notify();
    return buffers.subscribe(path, (e) => {
      if (e.type === 'reloaded') {
        stackRef.current = { past: [], future: [], lastEditAt: -Infinity };
        notify();
      }
    });
  }, [buffers, path, notify]);

  const commitEdit = useCallback(
    (nextText: string, coalesce = false) => {
      const b = buffers.get(path);
      if (!b || b.state === 'readOnly' || nextText === b.text) return;
      const now = performance.now();
      const s = stackRef.current;
      if (!coalesce || now - s.lastEditAt >= behavior('autosaveDebounceMs') || s.past.length === 0) {
        s.past.push(b.text);
        if (s.past.length > MAX_STUDIO_STEPS) s.past.shift();
      }
      s.lastEditAt = coalesce ? now : -Infinity;
      s.future = [];
      buffers.edit(path, nextText, 'user');
      notify();
    },
    [buffers, path, notify],
  );

  const undo = useCallback((): boolean => {
    const b = buffers.get(path);
    const s = stackRef.current;
    if (!b || b.state === 'readOnly' || s.past.length === 0) return false;
    const prev = s.past.pop()!;
    s.future.push(b.text);
    s.lastEditAt = -Infinity;
    buffers.edit(path, prev, 'user');
    notify();
    return true;
  }, [buffers, path, notify]);

  const redo = useCallback((): boolean => {
    const b = buffers.get(path);
    const s = stackRef.current;
    if (!b || b.state === 'readOnly' || s.future.length === 0) return false;
    const next = s.future.pop()!;
    s.past.push(b.text);
    s.lastEditAt = -Infinity;
    buffers.edit(path, next, 'user');
    notify();
    return true;
  }, [buffers, path, notify]);

  useEffect(() => {
    return registerUndoRedo(viewKey, {
      canUndo: () => buffers.get(path)?.state !== 'readOnly' && stackRef.current.past.length > 0,
      canRedo: () => buffers.get(path)?.state !== 'readOnly' && stackRef.current.future.length > 0,
      undo,
      redo,
      subscribe: (cb) => {
        subsRef.current.add(cb);
        return () => subsRef.current.delete(cb);
      },
    });
  }, [viewKey, buffers, path, undo, redo]);

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent) => {
      if (isEditableElement(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      const lower = e.key.toLowerCase();
      if (lower === 'z' && !e.shiftKey) {
        if (undo()) {
          e.preventDefault();
          e.stopPropagation();
        }
      } else if ((lower === 'z' && e.shiftKey) || (e.ctrlKey && !e.metaKey && !e.shiftKey && lower === 'y')) {
        if (redo()) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    },
    [undo, redo],
  );

  return {
    commitEdit,
    undo,
    redo,
    canUndo: stackRef.current.past.length > 0,
    canRedo: stackRef.current.future.length > 0,
    onKeyDown,
  };
}
