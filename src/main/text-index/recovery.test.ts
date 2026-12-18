import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchResult } from '../../contracts/text-index';
import { createTextIndex, type TextIndexChannel } from './index';
import type { FromWorker, ToWorker } from './worker-core';

/** A worker stand-in that records what it is sent and can answer or die on command. */
function fakeWorker() {
  const sent: ToWorker[] = [];
  let reply: (message: FromWorker) => void = () => {};
  let die: (error: unknown) => void = () => {};
  const channel: TextIndexChannel = {
    post: (message) => sent.push(message),
    onMessage: (listener) => (reply = listener),
    onFailure: (listener) => (die = listener),
    close: async () => {},
  };
  return { channel, sent, reply: (m: FromWorker) => reply(m), die: (e: unknown) => die(e) };
}

afterEach(() => vi.useRealTimers());

describe('text index recovery', () => {
  it('settles all requests and startup waiters on close and ignores late worker messages', async () => {
    const worker = fakeWorker();
    const onReady = vi.fn();
    const onFailed = vi.fn();
    const index = createTextIndex({
      root: '/w', caseInsensitive: false, textSizeLimitBytes: 1000, ignoreGlobs: [],
      channel: worker.channel, onReady, onFailed,
    });
    const pending = Promise.all([index.ready, index.search('test', 1), index.searchDocuments('test', 1), index.snippets('test', []), index.dump()]);
    await index.close();
    const empty = { hits: [], total: 0, ready: false };
    await expect(pending).resolves.toEqual([undefined, empty, empty, {}, []]);
    worker.reply({ type: 'ready' });
    worker.die('late exit');
    expect(onReady).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('answers waiting searches when the worker dies, restarts a bounded number of times, then offers retry', async () => {
    vi.useFakeTimers();
    const workers = [fakeWorker()];
    const failed = vi.fn();
    const index = createTextIndex({
      root: '/w', caseInsensitive: true, textSizeLimitBytes: 1000, ignoreGlobs: [],
      channel: workers[0]!.channel,
      restart: () => {
        const next = fakeWorker();
        workers.push(next);
        return next.channel;
      },
      restartLimit: 2,
      restartBackoffMs: 100,
      onFailed: failed,
    });
    const waiting = index.search('alpha', 10);
    workers[0]!.die(new Error('crash'));
    await expect(waiting).resolves.toEqual({ hits: [], total: 0, ready: false });
    // Between failure and restart, searches answer at once as still indexing.
    await expect(index.search('alpha', 10)).resolves.toEqual({ hits: [], total: 0, ready: false });

    await vi.advanceTimersByTimeAsync(100);
    expect(workers).toHaveLength(2);
    // The replacement rebuilds from the folder itself.
    expect(workers[1]!.sent.map((m) => m.type)).toEqual(['init', 'changes', 'ready']);
    const answered = index.search('alpha', 10);
    const asked = workers[1]!.sent.at(-1) as Extract<ToWorker, { type: 'search' }>;
    const result: SearchResult = { hits: [{ path: 'a.md' as never, score: 1 }], total: 1, ready: true };
    workers[1]!.reply({ type: 'search', id: asked.id, result });
    await expect(answered).resolves.toEqual(result);

    workers[1]!.die('again');
    await vi.advanceTimersByTimeAsync(199);
    expect(workers).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(workers).toHaveLength(3);
    workers[2]!.die('third');
    expect(failed).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(workers).toHaveLength(3);
    await expect(index.search('alpha', 10)).resolves.toEqual({ hits: [], total: 0, ready: false, unavailable: true });
    await expect(index.snippets('alpha', [])).resolves.toEqual({});

    index.retry();
    expect(workers).toHaveLength(4);
    expect(workers[3]!.sent.map((m) => m.type)).toEqual(['init', 'changes', 'ready']);
    await index.close();
  });

  it('catches synchronous restart throws, resolves ready on give-up, and resets failures after a stable run', async () => {
    vi.useFakeTimers();
    const initial = fakeWorker();
    const workers = [initial];
    let throwOnRestart = true;
    const failed = vi.fn();
    let clock = 0;
    const index = createTextIndex({
      root: '/w', caseInsensitive: true, textSizeLimitBytes: 1000, ignoreGlobs: [],
      channel: initial.channel,
      restart: () => {
        if (throwOnRestart) throw new Error('spawn failed');
        const next = fakeWorker();
        workers.push(next);
        return next.channel;
      },
      restartLimit: 1,
      restartBackoffMs: 100,
      stableResetMs: 10_000,
      now: () => clock,
      onFailed: failed,
    });
    initial.die(new Error('crash'));
    await vi.advanceTimersByTimeAsync(100);
    // Synchronous throw in restart() must not strand state in 'restarting' or leave ready hanging.
    expect(failed).toHaveBeenCalledOnce();
    await expect(index.ready).resolves.toBeUndefined();
    await expect(index.search('alpha', 10)).resolves.toEqual({ hits: [], total: 0, ready: false, unavailable: true });

    // Recovery after retry + staying ready past stableResetMs earns back the restart allowance.
    throwOnRestart = false;
    index.retry();
    expect(workers).toHaveLength(2);
    workers[1]!.reply({ type: 'ready' });
    clock += 10_000;
    workers[1]!.die('later blip');
    await vi.advanceTimersByTimeAsync(100);
    expect(workers).toHaveLength(3);
    workers[2]!.reply({ type: 'ready' });
    clock += 10_000;
    workers[2]!.die('another later blip');
    await vi.advanceTimersByTimeAsync(100);
    expect(workers).toHaveLength(4);
    expect(failed).toHaveBeenCalledOnce();
    await index.close();
  });
});
