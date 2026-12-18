import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WatcherState } from '../../contracts/watcher';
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

  it('never subscribes after close, and closes a subscription that finishes late', async () => {
    let finish: (handle: WatcherHandle) => void = () => {};
    const close = vi.fn(async () => {});
    const handle: WatcherHandle = { onExternalChanges: () => () => {}, expectSelfChange: () => {}, close };
    const onLive = vi.fn();
    const watcher = superviseWatcher({
      after: Promise.resolve(),
      start: () => new Promise((resolve) => (finish = resolve)),
      onLive, onState: () => {}, onError: () => {},
      restartLimit: 1, restartBackoffMs: 1, stableResetMs: 1,
    });
    await Promise.resolve();
    await watcher.close();
    finish(handle);
    await vi.waitFor(() => expect(close).toHaveBeenCalled());
    expect(onLive).not.toHaveBeenCalled();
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
