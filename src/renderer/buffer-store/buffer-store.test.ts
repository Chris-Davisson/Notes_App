import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BufferEvent } from '../../contracts/buffer-store';
import type { EventMap, InvokeArgs, InvokeChannel, InvokeResult } from '../../contracts/ipc';
import type { WsPath } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import { createConflictFatigue } from '../conflict-bar/fatigue';
import { createBufferStore } from '.';
import { historySlot } from './editor-history';

const DEBOUNCE = 500;
const p = (s: string) => s as WsPath;

/** In-memory disk behind the two fs channels, with an "agent" that edits it. */
function fakeApi(files: Record<string, string>) {
  let clock = 1000;
  const disk = new Map(Object.entries(files).map(([k, v]) => [k, { text: v, mtimeMs: clock++ }]));
  let externalListener: ((changes: FileChange[]) => void) | null = null;
  const writes: string[] = [];
  // Let a test type, close, or reopen once IPC has picked up its arguments.
  let pause: { channel: 'fs:readText' | 'fs:writeText'; started(): void; wait: Promise<void> } | undefined;
  function pauseNext(channel: 'fs:readText' | 'fs:writeText') {
    let started!: () => void;
    let resume!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const wait = new Promise<void>((resolve) => { resume = resolve; });
    pause = { channel, started, wait };
    return { entered, resume };
  }
  const invoke = vi.fn(async <C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<InvokeResult<C>> => {
    if (pause?.channel === channel) {
      const { started, wait } = pause;
      pause = undefined;
      started();
      await wait;
    }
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
  const emitExternal = (changes: FileChange[]) => externalListener?.(changes);
  return { api: { invoke, on } as never, invoke, disk, writes, agentWrites, emitExternal, pauseNext };
}

let events: BufferEvent[];
beforeEach(() => {
  vi.useFakeTimers();
  events = [];
});
afterEach(() => vi.useRealTimers());

type Snapshot = (buffer: { path: WsPath; text: string }) => Promise<void>;

function setup(files: Record<string, string>, beforeConflict?: Snapshot, beforeDiscard?: Snapshot, caseInsensitive = false) {
  const fake = fakeApi(files);
  const store = createBufferStore({
    api: fake.api,
    sessionId: 'workspace-a',
    autosaveDebounceMs: DEBOUNCE,
    caseInsensitive,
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

describe('protecting drafts during close and workspace switches', () => {
  const path = p('a.md');

  it('retains a denied last autosave, backs up the draft, and clears its error on retry', async () => {
    const backup = vi.fn<Snapshot>().mockResolvedValue(undefined);
    const { store, invoke, disk } = setup({ [path]: 'original' }, undefined, backup);
    await store.hold(path);
    store.edit(path, 'mine', 'user');
    invoke.mockResolvedValueOnce({ ok: false, reason: 'denied', message: 'Permission denied' });
    await store.release(path);
    expect(store.get(path)).toMatchObject({ text: 'mine', state: 'dirty', saveError: 'Permission denied' });
    expect(backup).toHaveBeenCalledWith(expect.objectContaining({ text: 'mine' }));
    expect(disk.get(path)?.text).toBe('original');
    expect(events.some((event) => event.type === 'closed')).toBe(false);
    expect((await store.hold(path)).text).toBe('mine');
    await store.save(path);
    expect(store.get(path)?.saveError).toBeUndefined();
    expect(disk.get(path)?.text).toBe('mine');
  });

  it('treats rejected writes and failed backups as unresolved and allows retry', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const backup = vi.fn<Snapshot>().mockRejectedValueOnce(new Error('History full')).mockResolvedValue(undefined);
    const { store, invoke } = setup({ [path]: 'original' }, undefined, backup);
    await store.open(path);
    store.edit(path, 'mine', 'user');
    invoke.mockRejectedValueOnce(new Error('Disk full'));
    expect(await store.prepareToLeave()).toBe(false);
    expect(store.get(path)).toMatchObject({ text: 'mine', state: 'dirty', saveError: 'History full' });
    store.edit(path, 'latest', 'user');
    invoke.mockRejectedValueOnce(new Error('Disk full'));
    expect(await store.prepareToLeave()).toBe(true);
    expect(backup).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'latest' }));
    expect(store.get(path)).toMatchObject({ state: 'dirty', saveError: 'Disk full' });
    log.mockRestore();
  });

  it.each([true, false])('backs up typing after the conflict was first reported (autoSave=%s)', async (autoSave) => {
    const backup = vi.fn<Snapshot>().mockResolvedValue(undefined);
    const { store, agentWrites, writes } = setup({ [path]: 'original' }, backup, backup);
    store.setAutoSave(autoSave);
    await store.open(path);
    store.edit(path, 'mine', 'user');
    agentWrites(path, 'external');
    await flush();
    store.edit(path, 'newer draft', 'user');
    expect(await store.prepareToLeave()).toBe(true);
    expect(backup.mock.calls.map(([b]) => b.text)).toEqual(['mine', 'newer draft']);
    expect(writes).toEqual([]);
    expect(store.get(path)?.state).toBe('conflict');
  });

  it('does not acknowledge a draft changed while a manual backup was running', async () => {
    const { store, writes } = setup({ [path]: 'original' }, undefined, async (b) => {
      if (b.text === 'draft') store.edit(path, 'newer', 'user');
    });
    store.setAutoSave(false);
    await store.open(path);
    store.edit(path, 'draft', 'user');
    expect(await store.prepareToLeave()).toBe(false);
    expect(await store.prepareToLeave()).toBe(true);
    expect(writes).toEqual([]);
  });

  it('keeps the draft when Revert or Accept Disk cannot record its backup', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, agentWrites } = setup({ [path]: 'original' }, undefined, async () => {
      throw new Error('History full');
    });
    store.setAutoSave(false);
    await store.open(path);
    store.edit(path, 'mine', 'user');
    await store.revert(path);
    expect(store.get(path)).toMatchObject({ state: 'dirty', text: 'mine', saveError: 'History full' });
    agentWrites(path, 'external');
    await store.resolveConflict(path, 'acceptDisk');
    expect(store.get(path)).toMatchObject({ state: 'conflict', text: 'mine', saveError: 'History full' });
    log.mockRestore();
  });

  it('waits for pending editor changes and refuses to leave after a failed or incomplete flush', async () => {
    const { store, disk } = setup({ [path]: 'original' });
    await store.open(path);
    let pending = true;
    const flushEdits = vi.fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Editor unavailable'))
      .mockResolvedValueOnce(undefined)
      .mockImplementation(async () => {
        store.edit(path, 'serialized', 'user');
        pending = false;
      });
    store.addFlusher(path, { pending: () => pending, flush: flushEdits });
    expect(store.unsavedPaths()).toContain(path);
    expect(await store.prepareToLeave()).toBe(false);
    expect(store.get(path)?.saveError).toBe('Editor unavailable');
    expect(await store.prepareToLeave()).toBe(false);
    expect(await store.prepareToLeave()).toBe(true);
    expect(disk.get(path)?.text).toBe('serialized');
    expect(store.get(path)?.saveError).toBeUndefined();
  });

  it('allows a held editor conversion backed up by its flusher without normalizing the file', async () => {
    const { store, writes } = setup({ [path]: 'original' });
    await store.open(path);
    const record = vi.fn(async () => {});
    store.addFlusher(path, { pending: () => true, hasUnstoredEdits: () => false, flush: record });
    expect(await store.prepareToLeave()).toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
  });

  it('scopes reads and writes to their session and cancels late autosaves and unmount work after retirement', async () => {
    const { store, invoke, writes, agentWrites } = setup({ [path]: 'original' });
    await store.hold(path);
    store.edit(path, 'mine', 'user');
    expect(await store.prepareToLeave()).toBe(true);
    expect(invoke).toHaveBeenCalledWith('fs:readText', path, 'workspace-a');
    expect(invoke).toHaveBeenCalledWith('fs:writeText', expect.objectContaining({ text: 'mine' }), 'workspace-a');
    store.edit(path, 'late', 'user');
    expect(store.lifetime.aborted).toBe(false);
    store.retire();
    expect(store.lifetime.aborted).toBe(true);
    agentWrites(path, 'other workspace');
    await store.release(path);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(writes).toEqual(['mine']);
    expect(store.get(path)).toBeUndefined();
  });
});

describe('edits during disk operations', () => {
  const path = p('a.md');

  it('keeps typing that arrives while a clean reload is reading the file', async () => {
    const backup = vi.fn<Snapshot>().mockResolvedValue(undefined);
    const { store, agentWrites, pauseNext } = setup({ [path]: 'original' }, backup);
    await store.open(path);
    const read = pauseNext('fs:readText');
    agentWrites(path, 'external');
    await read.entered;
    store.edit(path, 'typed during read', 'user');
    read.resume();
    await flush();
    expect(store.get(path)).toMatchObject({ state: 'conflict', text: 'typed during read' });
    expect(backup).toHaveBeenCalledWith(expect.objectContaining({ text: 'typed during read' }));
  });

  it('only marks text submitted by Keep Mine as written', async () => {
    const { store, agentWrites, pauseNext, disk } = setup({ [path]: 'original' });
    store.setAutoSave(false);
    await store.open(path);
    store.edit(path, 'mine', 'user');
    agentWrites(path, 'external');
    const write = pauseNext('fs:writeText');
    const resolving = store.resolveConflict(path, 'keepMine');
    await write.entered;
    store.edit(path, 'new typing', 'user');
    write.resume();
    await resolving;
    expect(store.get(path)).toMatchObject({ state: 'dirty', text: 'new typing', diskText: 'mine' });
    expect(disk.get(path)?.text).toBe('mine');
  });

  it('rechecks the revision before accepting a disk version', async () => {
    const { store, agentWrites, pauseNext } = setup({ [path]: 'original' });
    await store.open(path);
    store.edit(path, 'mine', 'user');
    agentWrites(path, 'external');
    const read = pauseNext('fs:readText');
    const resolving = store.resolveConflict(path, 'acceptDisk');
    await read.entered;
    store.edit(path, 'new typing', 'user');
    read.resume();
    await resolving;
    expect(store.get(path)).toMatchObject({ state: 'conflict', text: 'new typing' });
  });

  it('does not remove a buffer held again during the last release', async () => {
    const { store, pauseNext } = setup({ [path]: 'original' });
    await store.hold(path);
    store.edit(path, 'mine', 'user');
    const write = pauseNext('fs:writeText');
    const closing = store.release(path);
    await write.entered;
    await store.hold(path);
    write.resume();
    await closing;
    expect(store.get(path)).toMatchObject({ state: 'clean', text: 'mine' });
    await store.release(path);
    expect(store.get(path)).toBeUndefined();
  });

  it('releases a file even if the tab disappeared during its initial read', async () => {
    const { store, pauseNext } = setup({ [path]: 'original' });
    const read = pauseNext('fs:readText');
    const opening = store.hold(path);
    await read.entered;
    const closing = store.release(path);
    read.resume();
    await Promise.all([opening, closing]);
    expect(store.get(path)).toBeUndefined();
  });

  it('reports hasUnsaved case-insensitively across dirty state and pending flushers', async () => {
    const { store } = setup({ 'Notes/Board.kanban': 'clean' }, undefined, undefined, true);
    await store.open(p('Notes/Board.kanban'));
    expect(store.hasUnsaved(p('notes/board.kanban'))).toBe(false);
    let pending = true;
    store.addFlusher(p('Notes/Board.kanban'), { pending: () => pending, flush: async () => {} });
    expect(store.hasUnsaved(p('notes/board.kanban'))).toBe(true);
    pending = false;
    expect(store.hasUnsaved(p('notes/board.kanban'))).toBe(false);
    store.edit(p('Notes/Board.kanban'), 'dirty', 'user');
    expect(store.hasUnsaved(p('notes/board.kanban'))).toBe(true);
    expect(store.hasUnsaved(p('other.md'))).toBe(false);
  });

  it('keeps cached undo across external directory updates while invalidating deleted folders', () => {
    const { store, emitExternal } = setup({ 'docs/note.md': 'hello' });
    const slot = historySlot<string>('markdown');
    slot.save(store, p('docs/note.md'), 'hello', 'saved', 10);
    emitExternal([{ type: 'update', stat: { path: p('docs'), kind: 'dir', size: 0, mtimeMs: 2000 } }]);
    expect(slot.take(store, p('docs/note.md'), 'hello')).toBe('saved');
    slot.save(store, p('docs/note.md'), 'hello', 'saved-again', 10);
    emitExternal([{ type: 'delete', path: p('docs') }]);
    expect(slot.take(store, p('docs/note.md'), 'hello')).toBeUndefined();
  });
});
