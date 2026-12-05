import { describe, expect, it } from 'vitest';
import { getUndoRedo, registerUndoRedo, snapshotUndoRedo } from './undo-redo';

describe('per-tab undo/redo registry', () => {
  it('registers, tracks state transitions, triggers undo/redo, and cleans up on unmount', () => {
    const past: string[] = [];
    const future: string[] = [];
    let cur = 'initial';
    const subs = new Set<() => void>();
    const notify = () => subs.forEach((fn) => fn());

    expect(snapshotUndoRedo('tab-1')).toEqual({ available: false, canUndo: false, canRedo: false });

    const unregister = registerUndoRedo('tab-1', {
      canUndo: () => past.length > 0,
      canRedo: () => future.length > 0,
      undo: () => {
        if (past.length === 0) return false;
        future.push(cur);
        cur = past.pop()!;
        notify();
        return true;
      },
      redo: () => {
        if (future.length === 0) return false;
        past.push(cur);
        cur = future.pop()!;
        notify();
        return true;
      },
      subscribe: (cb) => {
        subs.add(cb);
        return () => subs.delete(cb);
      },
    });

    expect(snapshotUndoRedo('tab-1')).toEqual({ available: true, canUndo: false, canRedo: false });
    // Snapshot identity must stay stable across reads when state has not changed.
    expect(snapshotUndoRedo('tab-1')).toBe(snapshotUndoRedo('tab-1'));

    past.push(cur);
    cur = 'step-1';
    notify();
    expect(snapshotUndoRedo('tab-1')).toEqual({ available: true, canUndo: true, canRedo: false });

    expect(getUndoRedo('tab-1')?.undo()).toBe(true);
    expect(cur).toBe('initial');
    expect(snapshotUndoRedo('tab-1')).toEqual({ available: true, canUndo: false, canRedo: true });

    expect(getUndoRedo('tab-1')?.redo()).toBe(true);
    expect(cur).toBe('step-1');
    expect(snapshotUndoRedo('tab-1')).toEqual({ available: true, canUndo: true, canRedo: false });

    unregister();
    expect(getUndoRedo('tab-1')).toBeUndefined();
    expect(snapshotUndoRedo('tab-1')).toEqual({ available: false, canUndo: false, canRedo: false });
  });
});
