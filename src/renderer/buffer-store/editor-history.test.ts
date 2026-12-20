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

  it('charges open stacks and inactive models together and releases each only once', async () => {
    const { cache, buffers } = session();
    const trim = vi.fn((n: number) => n);
    const dispose = vi.fn();
    cache.resize(1200);
    const older = cache.track(path, trim);
    older.update(400);
    historySlot('code', dispose).save(buffers, 'x.ts' as WsPath, 'x', 'closed', 100);
    const newer = cache.track('b.md' as WsPath, n => n);
    newer.update(900);
    await Promise.resolve();
    expect(dispose).toHaveBeenCalledWith('closed');
    expect(trim).toHaveBeenCalledWith(300);
    expect(newer.release()).toBe(true);
    expect(newer.release()).toBe(false);
    cache.resize(100);
    expect(trim).toHaveBeenLastCalledWith(100);
    older.release();
    cache.resize(1);
    expect(trim).toHaveBeenCalledTimes(2);
  });

  it('invalidates a folder and retiring views even if a replacement file has identical text', () => {
    const { buffers, cache } = session();
    const slot = historySlot<string>('markdown');
    const inside = 'folder/note.md' as WsPath;
    const outside = 'folders/note.md' as WsPath;
    const active = cache.track(inside, () => 0);
    slot.save(buffers, inside, 'same', 'old', 1);
    slot.save(buffers, outside, 'same', 'valid', 1);
    cache.invalidate('Folder' as WsPath, true, true);
    expect(active.release()).toBe(false);
    expect(slot.take(buffers, inside, 'same')).toBeUndefined();
    expect(slot.take(buffers, outside, 'same')).toBe('valid');
  });

  it('drops closed tab positions and cancels pending trims on retirement', async () => {
    const { cache, controller } = session();
    const trim = vi.fn(() => 0);
    cache.resize(100);
    cache.track(path, trim).update(200);
    const place = { anchor: 1, head: 1, scrollTop: 0 };
    cache.markdownPlaces.set('gone', place);
    cache.richPlaces.set('open', place);
    cache.retainTabs(new Set(['open']));
    expect(cache.markdownPlaces.size).toBe(0);
    expect(cache.richPlaces.size).toBe(1);
    controller.abort();
    await Promise.resolve();
    expect(cache.richPlaces.size).toBe(0);
    expect(trim).not.toHaveBeenCalled();
  });
});
