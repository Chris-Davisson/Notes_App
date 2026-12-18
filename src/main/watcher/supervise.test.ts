import type { SubscribeCallback } from '@parcel/watcher';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WatcherState } from '../../contracts/watcher';
import * as fsStat from '../fs-stat';
import { createWatcher, superviseWatcher, type WatcherHandle } from '.';

afterEach(() => vi.useRealTimers());

/** Subscriptions that succeed or throw on command and can report errors later. */
function fakeStarts() {
  const errors: ((error: unknown) => void)[] = [];
  const closed: number[] = [];
  let refuse = false;
  const start = vi.fn(async (onError: (error: unknown) => void) => {
    if (refuse) throw new Error('cannot subscribe');
    const id = errors.length;
    errors.push(onError);
    return { onExternalChanges: () => () => {}, expectSelfChange: () => {}, close: async () => void closed.push(id) } satisfies WatcherHandle;
  });
  return { start, errors, closed, refuse: (value: boolean) => (refuse = value) };
}

describe('watcher supervisor', () => {
  it('resubscribes after errors with doubling waits, gives up after the limit, and retry starts fresh', async () => {
    vi.useFakeTimers();
    const starts = fakeStarts();
    const states: WatcherState[] = [];
    const lives: boolean[] = [];
    let clock = 0;
    const watcher = superviseWatcher({
      after: Promise.resolve(),
      start: starts.start,
      onLive: (_, restarted) => lives.push(restarted),
      onState: (state) => states.push(state),
      onError: () => {},
      restartLimit: 2,
      restartBackoffMs: 100,
      stableResetMs: 10_000,
      now: () => clock,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(watcher.state()).toBe('live');
    expect(lives).toEqual([false]);

    starts.errors[0]!('dropped events');
    expect(starts.closed).toEqual([0]);
    expect(watcher.state()).toBe('restarting');
    // A second report from the closed subscription is not another failure.
    starts.errors[0]!('again');
    await vi.advanceTimersByTimeAsync(100);
    expect(starts.start).toHaveBeenCalledTimes(2);
    expect(lives).toEqual([false, true]);

    starts.refuse(true);
    starts.errors[1]!('lost root');
    await vi.advanceTimersByTimeAsync(199);
    expect(starts.start).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(starts.start).toHaveBeenCalledTimes(3);
    expect(watcher.state()).toBe('failed');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(starts.start).toHaveBeenCalledTimes(3);
    expect(states).toEqual(['live', 'restarting', 'live', 'restarting', 'failed']);

    starts.refuse(false);
    watcher.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(watcher.state()).toBe('live');
    expect(lives).toEqual([false, true, true]);

    // Live long enough earns back the whole allowance.
    clock += 10_000;
    starts.errors[2]!('dropped events');
    await vi.advanceTimersByTimeAsync(100);
    expect(watcher.state()).toBe('live');
    await watcher.close();
    expect(starts.closed).toContain(3);
  });

  it('never subscribes after close, and waits for an in-flight start to finish and close', async () => {
    let finish: (handle: WatcherHandle) => void = () => {};
    let finishClose: () => void = () => {};
    const close = vi.fn(() => new Promise<void>((resolve) => (finishClose = resolve)));
    const handle: WatcherHandle = { onExternalChanges: () => () => {}, expectSelfChange: () => {}, close };
    const onLive = vi.fn();
    const watcher = superviseWatcher({
      after: Promise.resolve(),
      start: () => new Promise((resolve) => (finish = resolve)),
      onLive, onState: () => {}, onError: () => {},
      restartLimit: 1, restartBackoffMs: 1, stableResetMs: 1,
    });
    await Promise.resolve();
    let closed = false;
    const closing = watcher.close().then(() => (closed = true));
    await Promise.resolve();
    expect(closed).toBe(false);
    finish(handle);
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(closed).toBe(false);
    finishClose();
    await closing;
    expect(closed).toBe(true);
    expect(onLive).not.toHaveBeenCalled();
  });

  it('waits for an old subscription closing after an error before close() resolves', async () => {
    let reportError: (error: unknown) => void = () => {};
    let finishUnsub: () => void = () => {};
    const watcher = superviseWatcher({
      after: Promise.resolve(),
      start: async (onError) => {
        reportError = onError;
        return {
          onExternalChanges: () => () => {},
          expectSelfChange: () => {},
          close: () => new Promise<void>((resolve) => (finishUnsub = resolve)),
        };
      },
      onLive: () => {}, onState: () => {}, onError: () => {},
      restartLimit: 1, restartBackoffMs: 1000, stableResetMs: 1000,
    });
    await Promise.resolve();
    reportError(new Error('dropped'));
    let closed = false;
    const closing = watcher.close().then(() => (closed = true));
    await Promise.resolve();
    expect(closed).toBe(false);
    finishUnsub();
    await closing;
    expect(closed).toBe(true);
  });

  it('recovers from a failed stat, delivers later events and closes cleanly', async () => {
    vi.useFakeTimers();
    let send: SubscribeCallback = () => {};
    const error = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const stat = vi.spyOn(fsStat, 'statOrNull').mockRejectedValueOnce(error);
    const unsubscribe = vi.fn(async () => {});
    const onError = vi.fn();
    const receive = vi.fn();
    const watcher = superviseWatcher({
      after: Promise.resolve(),
      start: (report) => createWatcher({
        root: '/x', caseInsensitive: false, ignoreGlobs: [], onError: report,
        subscribe: async (_, cb) => {
          send = cb;
          return { unsubscribe };
        },
      }),
      onLive: (handle) => handle.onExternalChanges(receive),
      onState: () => {}, onError, restartLimit: 1, restartBackoffMs: 100, stableResetMs: 1000,
    });
    try {
      await vi.advanceTimersByTimeAsync(0);
      send(null, [{ type: 'update', path: '/x/locked.md' }]);
      await vi.advanceTimersByTimeAsync(0);
      expect(onError).toHaveBeenCalledWith(error);
      expect(watcher.state()).toBe('restarting');
      expect(unsubscribe).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(100);
      expect(watcher.state()).toBe('live');
      send(null, [{ type: 'delete', path: '/x/later.md' }]);
      await vi.advanceTimersByTimeAsync(0);
      expect(receive).toHaveBeenCalledWith([{ type: 'delete', path: 'later.md' }]);
    } finally {
      stat.mockRestore();
      await watcher.close();
    }
  });

  it('passes the native watcher errors on', async () => {
    let callback: (error: Error | null, events: never[]) => void = () => {};
    const subscribe = vi.fn(async (_root: string, cb: typeof callback) => {
      callback = cb;
      return { unsubscribe: async () => {} };
    });
    const onError = vi.fn();
    const handle = await createWatcher({ root: '/x', caseInsensitive: false, ignoreGlobs: [], subscribe: subscribe as never, onError });
    callback(new Error('Events were dropped'), []);
    expect(onError).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith(new Error('Events were dropped'));
    await handle.close();
  });
});
