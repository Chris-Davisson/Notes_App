import { describe, expect, it, vi } from 'vitest';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { editorHistory, historySlot } from './editor-history';

function session() {
  const controller = new AbortController();
  const buffers = { lifetime: controller.signal } as BufferStore;
  return { controller, buffers, cache: editorHistory(buffers) };
}

const path = 'a.md' as WsPath;

describe('workspace undo budget', () => {
  it('evicts in shared recency order across editors and immediately on lower limits', () => {
    const { buffers, cache } = session();
    const dispose = vi.fn();
    const md = historySlot<string>('markdown', dispose);
    const code = historySlot<string>('code', dispose);
    const other = historySlot<string>('board', dispose);
    cache.resize(1300);
    md.save(buffers, path, 'a', 'first', 100);
    code.save(buffers, path, 'a', 'second', 100);
    const first = md.take(buffers, path, 'a')!;
    md.save(buffers, path, 'a', first, 100);
    other.save(buffers, path, 'a', 'third', 100);
    expect(dispose.mock.calls).toEqual([['second']]);
    cache.resize(650);
    expect(dispose.mock.calls).toEqual([['second'], ['first']]);
    expect(other.take(buffers, path, 'a')).toBe('third');
  });

  it('rejects stale text, oversized models and retired sessions without leaking models', () => {
    const { buffers, cache, controller } = session();
    const disposed = vi.fn();
    const slot = historySlot<number>('code', disposed);
    cache.resize(1000);
    slot.save(buffers, path, 'a', 1, 10);
    expect(slot.take(session().buffers, path, 'a')).toBeUndefined();
    expect(slot.take(buffers, path, 'b')).toBeUndefined();
    slot.save(buffers, path, 'b', 2, 10);
    slot.save(buffers, 'b.md' as WsPath, 'b', 3, 1001);
    controller.abort();
    slot.save(buffers, path, 'b', 4, 10);
    expect(disposed.mock.calls).toEqual([[1], [3], [2], [4]]);
  });
});
