import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BufferEvent, BufferStore, FileBuffer } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { createOverlaySync } from './overlay';

const DEBOUNCE = 100;

function fakeBuffers() {
  const buffers = new Map<string, FileBuffer>();
  const listeners = new Set<(e: BufferEvent) => void>();
  const store = {
    get: (p: WsPath) => buffers.get(p),
    unsavedPaths: () => [...buffers.values()].filter((b) => b.text !== b.diskText).map((b) => b.path),
    subscribe: (_p: WsPath | '*', l: (e: BufferEvent) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as BufferStore;
  const set = (path: string, text: string, diskText: string) => {
    const buffer = { path: path as WsPath, text, diskText, diskMtimeMs: 0, bom: false, eol: 'lf', state: text === diskText ? 'clean' : 'dirty' } as FileBuffer;
    buffers.set(path, buffer);
    listeners.forEach((l) => l({ type: 'changed', buffer }));
  };
  return { store, set, listeners };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('overlay sync', () => {
  it("pushes dirty buffers inside a mounted page's folder, debounced, and clears them once saved", () => {
    const { store, set } = fakeBuffers();
    const send = vi.fn();
    const sync = createOverlaySync({ buffers: store, send, debounceMs: DEBOUNCE });
    const remove = sync.add('site/index.html' as WsPath);
    set('site/style.css', 'a', 'x');
    set('site/style.css', 'ab', 'x');
    set('other/style.css', 'b', 'x');
    set('note.md', 'c', 'x');
    vi.advanceTimersByTime(DEBOUNCE);
    expect(send.mock.calls).toEqual([['site/style.css', 'ab']]);
    set('site/style.css', 'ab', 'ab');
    vi.advanceTimersByTime(DEBOUNCE);
    expect(send.mock.calls.at(-1)).toEqual(['site/style.css', null]);
    // A clean buffer that was never pushed sends nothing.
    set('site/app.js', 'z', 'z');
    vi.advanceTimersByTime(DEBOUNCE);
    expect(send).toHaveBeenCalledTimes(2);
    remove();
  });

  it('sends buffers already unsaved when a page mounts', () => {
    const { store, set } = fakeBuffers();
    set('site/style.css', 'typed', 'saved');
    set('other/a.css', 'typed', 'saved');
    const send = vi.fn();
    const remove = createOverlaySync({ buffers: store, send, debounceMs: DEBOUNCE }).add('site/index.html' as WsPath);
    vi.advanceTimersByTime(DEBOUNCE);
    expect(send.mock.calls).toEqual([['site/style.css', 'typed']]);
    remove();
  });

  it('a root-level page covers only its own file, and the last remove stops listening', () => {
    const { store, set, listeners } = fakeBuffers();
    const send = vi.fn();
    const sync = createOverlaySync({ buffers: store, send, debounceMs: DEBOUNCE });
    const remove = sync.add('root.html' as WsPath);
    set('sibling.css', 'a', 'x');
    set('root.html', 'b', 'x');
    vi.advanceTimersByTime(DEBOUNCE);
    expect(send.mock.calls).toEqual([['root.html', 'b']]);
    expect(listeners.size).toBe(1);
    remove();
    expect(listeners.size).toBe(0);
  });
});
