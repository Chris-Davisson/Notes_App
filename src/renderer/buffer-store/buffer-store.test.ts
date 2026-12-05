import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BufferEvent } from '../../contracts/buffer-store';
import type { EventMap, InvokeArgs, InvokeChannel, InvokeResult } from '../../contracts/ipc';
import type { WsPath } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import { createConflictFatigue } from '../conflict-bar/fatigue';
import { createBufferStore } from '.';

const DEBOUNCE = 500;
const p = (s: string) => s as WsPath;

/** In-memory disk behind the two fs channels, with an "agent" that edits it. */
function fakeApi(files: Record<string, string>) {
  let clock = 1000;
  const disk = new Map(Object.entries(files).map(([k, v]) => [k, { text: v, mtimeMs: clock++ }]));
  let externalListener: ((changes: FileChange[]) => void) | null = null;
  const writes: string[] = [];
  const invoke = vi.fn(async <C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<InvokeResult<C>> => {
    if (channel === 'fs:readText') {
      const path = args[0] as WsPath;
      const f = disk.get(path);
      return (f ? { ok: true, content: { path, text: f.text, bom: false, eol: 'lf', size: f.text.length, mtimeMs: f.mtimeMs } } : { ok: false, reason: 'notFound' }) as InvokeResult<C>;
    }
    if (channel === 'fs:writeText') {
      const req = args[0] as InvokeArgs<'fs:writeText'>[0];
      const f = disk.get(req.path);
      const ok = req.expectedMtimeMs === null ? !f : f?.mtimeMs === req.expectedMtimeMs;
      if (!ok) return { ok: false, reason: 'conflict', disk: f ? { path: req.path, kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs } : null } as InvokeResult<C>;
      const mtimeMs = clock++;
      disk.set(req.path, { text: req.text, mtimeMs });
      writes.push(req.text);
      return { ok: true, stat: { path: req.path, kind: 'file', size: req.text.length, mtimeMs } } as InvokeResult<C>;
    }
    throw new Error(`unexpected ${channel}`);
  });
  const on = <C extends keyof EventMap>(channel: C, listener: (...payload: EventMap[C]) => void) => {
    if (channel === 'watcher:externalChanges') externalListener = listener as never;
    return () => {};
  };
  const agentWrites = (path: string, text: string) => {
    const mtimeMs = clock++;
    disk.set(path, { text, mtimeMs });
    externalListener?.([{ type: 'update', stat: { path: p(path), kind: 'file', size: text.length, mtimeMs } }]);
  };
  return { api: { invoke, on } as never, disk, writes, agentWrites };
}

let events: BufferEvent[];
beforeEach(() => {
  vi.useFakeTimers();
  events = [];
});
afterEach(() => vi.useRealTimers());

type Snapshot = (buffer: { path: WsPath; text: string }) => Promise<void>;

function setup(files: Record<string, string>, beforeConflict?: Snapshot, beforeDiscard?: Snapshot) {
  const fake = fakeApi(files);
  const store = createBufferStore({
    api: fake.api,
    autosaveDebounceMs: DEBOUNCE,
    caseInsensitive: false,
    ...(beforeConflict ? { beforeConflict } : {}),
    ...(beforeDiscard ? { beforeDiscard } : {}),
  });
  store.subscribe('*', (e) => events.push(e));
  store.connect();
  return { ...fake, store };
}

const flush = () => vi.runAllTimersAsync();

describe('buffer-store', () => {
  it('turns dirty only on user edits and autosaves after the debounce', async () => {
    const { store, writes } = setup({ 'a.md': 'one' });
    await store.open(p('a.md'));
    store.edit(p('a.md'), 'loaded', 'load');
    expect(store.get(p('a.md'))!.state).toBe('clean');
    store.edit(p('a.md'), 'two', 'user');
    expect(store.get(p('a.md'))!.state).toBe('dirty');
    await vi.advanceTimersByTimeAsync(DEBOUNCE - 1);
    expect(writes).toEqual([]);
    await flush();
    expect(writes).toEqual(['two']);
    expect(store.get(p('a.md'))).toMatchObject({ state: 'clean', diskText: 'two' });
  });

  it('reloads a clean buffer in place and reports old and new content', async () => {
    const { store, agentWrites } = setup({ 'a.md': 'one' });
    await store.open(p('a.md'));
    agentWrites('a.md', 'agent');
    await flush();
    expect(events).toContainEqual({ type: 'reloaded', path: 'a.md', oldContent: 'one', newContent: 'agent' });
    expect(store.get(p('a.md'))).toMatchObject({ state: 'clean', text: 'agent' });
  });

  it('holds autosave on conflict and records the unsaved text first', async () => {
    const order: string[] = [];
    const { store, agentWrites, writes } = setup({ 'a.md': 'one' }, async () => void order.push('beforeConflict'));
    store.subscribe('*', (e) => e.type === 'conflict' && order.push('conflict'));
    await store.open(p('a.md'));
    store.edit(p('a.md'), 'mine', 'user');
    agentWrites('a.md', 'agent');
    await flush();
    expect(order).toEqual(['beforeConflict', 'conflict']);
    store.edit(p('a.md'), 'mine more', 'user');
    await flush();
    expect(writes).toEqual([]);
    expect(store.get(p('a.md'))!.state).toBe('conflict');
  });

  it('resolves a conflict either way', async () => {
    const { store, agentWrites, disk } = setup({ 'a.md': 'one', 'b.md': 'one' });
    for (const path of ['a.md', 'b.md']) {
      await store.open(p(path));
      store.edit(p(path), 'mine', 'user');
      agentWrites(path, 'agent');
    }
    await flush();
    await store.resolveConflict(p('a.md'), 'keepMine');
    await store.resolveConflict(p('b.md'), 'acceptDisk');
    expect(disk.get('a.md')!.text).toBe('mine');
    expect(store.get(p('b.md'))).toMatchObject({ state: 'clean', text: 'agent' });
  });

  it('turns a held write into a conflict when the disk changed unseen', async () => {
    const { store, disk } = setup({ 'a.md': 'one' });
    await store.open(p('a.md'));
    disk.set('a.md', { text: 'sneaky', mtimeMs: 99999 });
    store.edit(p('a.md'), 'mine', 'user');
    await flush();
    expect(store.get(p('a.md'))!.state).toBe('conflict');
    expect(disk.get('a.md')!.text).toBe('sneaky');
  });

  it('flushAll writes every pending buffer at once', async () => {
    const { store, writes } = setup({ 'a.md': '1', 'b.md': '2' });
    await store.open(p('a.md'));
    await store.open(p('b.md'));
    store.edit(p('a.md'), 'A', 'user');
    store.edit(p('b.md'), 'B', 'user');
    await store.flushAll();
    expect(writes.sort()).toEqual(['A', 'B']);
  });

  it('opens one buffer per path even when asked twice at once', async () => {
    const { store, api } = setup({ 'a.md': 'x' });
    await Promise.all([store.open(p('a.md')), store.open(p('a.md'))]);
    expect((api as { invoke: ReturnType<typeof vi.fn> }).invoke).toHaveBeenCalledTimes(1);
    expect(events.filter((e) => e.type === 'opened')).toHaveLength(1);
  });

  it('records the unsaved text before every conflict, including while the bar is collapsed', async () => {
    const order: string[] = [];
    const { store, agentWrites } = setup({ 'a.md': 'one' }, async (b) => void order.push(`snapshot ${b.text}`));
    const fatigue = createConflictFatigue({ count: 3, windowMs: 60_000, quietMs: 30_000, caseInsensitive: false });
    store.subscribe('*', (e) => {
      if (e.type !== 'conflict') return;
      order.push(fatigue.isCollapsed(e.path) ? 'conflict (collapsed)' : 'conflict');
      fatigue.onConflict(e.path);
    });
    await store.open(p('a.md'));
    for (let i = 1; i <= 4; i++) {
      store.edit(p('a.md'), `mine ${i}`, 'user');
      agentWrites('a.md', `agent ${i}`);
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
    }
    expect(order).toEqual(['snapshot mine 1', 'conflict', 'snapshot mine 2', 'conflict', 'snapshot mine 3', 'conflict', 'snapshot mine 4', 'conflict (collapsed)']);
    expect(fatigue.isCollapsed(p('a.md'))).toBe(true);
  });

  it('still reports the conflict when recording the snapshot fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, agentWrites } = setup({ 'a.md': 'one' }, async () => {
      throw new Error('history unavailable');
    });
    await store.open(p('a.md'));
    store.edit(p('a.md'), 'mine', 'user');
    agentWrites('a.md', 'agent');
    await flush();
    expect(events.some((e) => e.type === 'conflict')).toBe(true);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('records the unsaved text before Accept Disk discards it', async () => {
    const discarded: string[] = [];
    const { store, agentWrites } = setup({ 'a.md': 'one' }, undefined, async (b) => void discarded.push(b.text));
    await store.open(p('a.md'));
    store.edit(p('a.md'), 'mine', 'user');
    agentWrites('a.md', 'agent');
    await flush();
    store.edit(p('a.md'), 'mine, typed during the conflict', 'user');
    await store.resolveConflict(p('a.md'), 'acceptDisk');
    expect(discarded).toEqual(['mine, typed during the conflict']);
    expect(store.get(p('a.md'))).toMatchObject({ state: 'clean', text: 'agent' });
  });

  it('refresh treats an app operation like an external change: clean reloads, dirty conflicts', async () => {
    const { store, disk } = setup({ 'a.md': 'one', 'b.md': 'one' });
    await store.open(p('a.md'));
    await store.open(p('b.md'));
    store.edit(p('b.md'), 'mine', 'user');
    disk.set('a.md', { text: 'restored', mtimeMs: 5000 });
    disk.set('b.md', { text: 'restored', mtimeMs: 5001 });
    await store.refresh(p('a.md'));
    await store.refresh(p('b.md'));
    expect(events).toContainEqual({ type: 'reloaded', path: 'a.md', oldContent: 'one', newContent: 'restored' });
    expect(store.get(p('b.md'))).toMatchObject({ state: 'conflict', text: 'mine' });
  });

  it('keeps a held buffer until the last hold is released, saving it before it closes', async () => {
    const { store, writes } = setup({ 'a.md': 'one' });
    await store.hold(p('a.md'));
    await store.hold(p('a.md'));
    store.edit(p('a.md'), 'two', 'user');
    await store.release(p('a.md'));
    expect(store.get(p('a.md'))).toBeDefined();
    await store.release(p('a.md'));
    expect(writes).toEqual(['two']);
    expect(store.get(p('a.md'))).toBeUndefined();
    expect(events.some((e) => e.type === 'closed')).toBe(true);
  });

  describe('pending editor edits (addFlusher)', () => {
    it('runs flushers before flushAll and close save', async () => {
      const { store, writes } = setup({ 'a.md': 'one' });
      await store.open(p('a.md'));
      let held = 'typed';
      store.addFlusher(p('a.md'), {
        pending: () => held !== '',
        flush: async () => {
          store.edit(p('a.md'), held, 'user');
          held = '';
        },
      });
      await store.flushAll();
      expect(writes).toEqual(['typed']);
      held = 'more';
      await store.close(p('a.md'));
      expect(writes).toEqual(['typed', 'more']);
    });

    it('turns an external change into a conflict while an editor holds typing, never a reload', async () => {
      const { store, agentWrites, writes } = setup({ 'a.md': 'one' });
      await store.open(p('a.md'));
      let held = 'mine';
      store.addFlusher(p('a.md'), {
        pending: () => held !== '',
        flush: async () => {
          store.edit(p('a.md'), held, 'user');
          held = '';
        },
      });
      agentWrites('a.md', 'agent');
      await flush();
      expect(events.some((e) => e.type === 'reloaded')).toBe(false);
      expect(store.get(p('a.md'))).toMatchObject({ state: 'conflict', text: 'mine' });
      expect(writes).toEqual([]);
    });

    it('reloads as before once the flusher is removed', async () => {
      const { store, agentWrites } = setup({ 'a.md': 'one' });
      await store.open(p('a.md'));
      const remove = store.addFlusher(p('a.md'), { pending: () => true, flush: async () => {} });
      remove();
      agentWrites('a.md', 'agent');
      await flush();
      expect(store.get(p('a.md'))).toMatchObject({ state: 'clean', text: 'agent' });
    });
  });

  describe('manual save, explicit save, and revert', () => {
    it('holds edits in memory when autoSave is false until explicit save or setAutoSave(true)', async () => {
      const discarded: string[] = [];
      const { store, writes } = setup({ 'a.md': 'one', 'b.md': 'two' }, undefined, async (b) => void discarded.push(b.text));
      store.setAutoSave(false);
      expect(store.isAutoSave()).toBe(false);

      await store.open(p('a.md'));
      await store.open(p('b.md'));
      store.edit(p('a.md'), 'edited-a', 'user');
      store.edit(p('b.md'), 'edited-b', 'user');
      await flush();
      expect(writes).toEqual([]);
      expect(store.get(p('a.md'))!.state).toBe('dirty');

      // Undoing back to diskText returns the buffer to clean without writing.
      store.edit(p('b.md'), 'two', 'user');
      expect(store.get(p('b.md'))!.state).toBe('clean');

      // Explicit save writes only the requested file.
      await store.save(p('a.md'));
      expect(writes).toEqual(['edited-a']);
      expect(store.get(p('a.md'))).toMatchObject({ state: 'clean', diskText: 'edited-a' });

      // Revert snapshots unsaved text via beforeDiscard and restores diskText.
      store.edit(p('a.md'), 'unsaved-draft', 'user');
      await store.revert(p('a.md'));
      expect(discarded).toEqual(['unsaved-draft']);
      expect(store.get(p('a.md'))).toMatchObject({ state: 'clean', text: 'edited-a' });
      expect(events).toContainEqual({ type: 'reloaded', path: 'a.md', oldContent: 'unsaved-draft', newContent: 'edited-a' });

      // Turning autoSave back on schedules and flushes dirty buffers.
      store.edit(p('b.md'), 'auto-b', 'user');
      store.setAutoSave(true);
      expect(store.isAutoSave()).toBe(true);
      await flush();
      expect(writes).toEqual(['edited-a', 'auto-b']);
    });

    it('closes a dirty buffer in manual mode without writing to disk, recording unsaved text first', async () => {
      const discarded: string[] = [];
      const { store, writes } = setup({ 'a.md': 'one' }, undefined, async (b) => void discarded.push(b.text));
      store.setAutoSave(false);
      await store.open(p('a.md'));
      store.edit(p('a.md'), 'draft', 'user');
      await store.close(p('a.md'));
      expect(writes).toEqual([]);
      expect(discarded).toEqual(['draft']);
    });
  });
});
