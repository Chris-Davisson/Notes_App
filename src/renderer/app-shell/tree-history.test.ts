import { describe, expect, it, vi } from 'vitest';
import type { OperationSummary } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';

vi.mock('../ipc', () => ({ api: {} }));
const { nextHistory } = await import('./tree-history');

const op = (id: string, kind: OperationSummary['kind'], undone = false): OperationSummary => ({
  id,
  kind,
  label: `${kind} ${id}`,
  time: 1,
  touched: ['a.md' as WsPath],
  undone,
});

describe('tree-history', () => {
  it('tracks tree move and trash redos in LIFO order and clears redo when a new tree change lands', () => {
    let state = nextHistory({ operations: [], redo: [] }, [op('2', 'trash'), op('1', 'move')]);
    expect(state.redo).toEqual([]);

    // Undo newest (2), then older (1): redo order must be 1 first, then 2.
    state = nextHistory(state, [op('2', 'trash', true), op('1', 'move', false)]);
    expect(state.redo).toEqual(['2']);
    state = nextHistory(state, [op('2', 'trash', true), op('1', 'move', true)]);
    expect(state.redo).toEqual(['2', '1']);

    // Redo 1: only 2 stays on the redo stack.
    state = nextHistory(state, [op('2', 'trash', true), op('1', 'move', false)]);
    expect(state.redo).toEqual(['2']);

    // A non-tree operation (addTask / restore) never clears the tree redo stack.
    state = nextHistory(state, [op('task', 'addTask', false), op('2', 'trash', true), op('1', 'move', false)]);
    expect(state.redo).toEqual(['2']);

    // A new tree operation clears redo.
    state = nextHistory(state, [op('3', 'move', false), op('task', 'addTask', false), op('2', 'trash', true), op('1', 'move', false)]);
    expect(state.redo).toEqual([]);
  });
});
