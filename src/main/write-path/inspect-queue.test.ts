import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { workerInspector } from './inspect';

// Control the gap between requesting termination and the worker actually exiting.
const workers: EventEmitter[] = [];
vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    constructor() {
      super();
      workers.push(this);
    }
    unref() {}
    terminate() {
      return new Promise((resolve) => this.once('exit', resolve));
    }
  },
}));

afterEach(() => {
  vi.useRealTimers();
  workers.length = 0;
});

it('keeps a timed-out worker in its slot until exit and releases each slot only once', async () => {
  vi.useFakeTimers();
  const inspect = workerInspector('fixture.cjs', () => ({
    timeoutMs: 100, memoryMb: 64, maxConcurrent: 1,
    limits: { fileBytes: 1024, expandedBytes: 1024, archiveEntries: 1, sqliteCount: 1 },
  }));
  const request = () => inspect({ kind: 'pdfPages', absolute: 'file.pdf' });
  const first = request();
  const second = request();
  const third = request();
  await vi.advanceTimersByTimeAsync(100);
  await expect(first).resolves.toMatchObject({ ok: false, reason: 'tooLarge' });
  expect(workers).toHaveLength(1);
  workers[0]!.emit('exit', 1);
  expect(workers).toHaveLength(2);
  workers[1]!.emit('message', { ok: true, pages: [] });
  await expect(second).resolves.toEqual({ ok: true, pages: [] });
  expect(workers).toHaveLength(2);
  workers[1]!.emit('exit', 0);
  expect(workers).toHaveLength(3);
  workers[2]!.emit('exit', 3);
  await expect(third).resolves.toMatchObject({ ok: false, reason: 'error' });
  expect(vi.getTimerCount()).toBe(0);
});

it('frees the slot of a worker that will not stop, and refuses at once while every slot is stuck', async () => {
  vi.useFakeTimers();
  const inspect = workerInspector('fixture.cjs', () => ({
    timeoutMs: 100, memoryMb: 64, maxConcurrent: 2,
    limits: { fileBytes: 1024, expandedBytes: 1024, archiveEntries: 1, sqliteCount: 1 },
  }));
  const request = () => inspect({ kind: 'pdfPages', absolute: 'file.pdf' });
  // Two reads hang in native code (the mock worker never exits on terminate); a third waits.
  const first = request();
  const second = request();
  const third = request();
  await vi.advanceTimersByTimeAsync(100);
  await expect(first).resolves.toMatchObject({ ok: false, reason: 'tooLarge' });
  await expect(second).resolves.toMatchObject({ ok: false, reason: 'tooLarge' });
  expect(workers).toHaveLength(2);

  // Still running a timeout later: stuck. The first one's slot goes to the waiting read.
  await vi.advanceTimersByTimeAsync(100);
  expect(workers).toHaveLength(3);
  // Both slots' original workers are stuck: a new read is answered at once, without a worker.
  await expect(request()).resolves.toMatchObject({ ok: false, reason: 'error', message: expect.stringMatching(/still stopping/) });
  expect(workers).toHaveLength(3);
  workers[2]!.emit('message', { ok: true, pages: [] });
  await expect(third).resolves.toEqual({ ok: true, pages: [] });

  // One stuck worker finally exits: reads run again.
  workers[0]!.emit('exit', 1);
  const later = request();
  expect(workers).toHaveLength(4);
  workers[3]!.emit('message', { ok: true, pages: [{ width: 1, height: 1 }] });
  await expect(later).resolves.toEqual({ ok: true, pages: [{ width: 1, height: 1 }] });
  for (const worker of workers.slice(1)) worker.emit('exit', 0);
  expect(vi.getTimerCount()).toBe(0);
});
