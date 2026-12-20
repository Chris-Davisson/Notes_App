import { Worker } from 'node:worker_threads';
import { behavior } from '../../shared/config';
import { logDiagnostic } from '../diagnostics';
import { type InspectLimits, type Inspector, type InspectResult, runInspection, tooLarge } from './inspect-core';

export type { Inspector } from './inspect-core';

/** The limits in config/behavior.json, read per request so a config change applies at once. */
export const inspectLimits = (): InspectLimits => ({
  fileBytes: behavior('inspectFileLimitBytes'),
  expandedBytes: behavior('inspectExpandedLimitBytes'),
  archiveEntries: behavior('archiveEntryLimit'),
  sqliteCount: behavior('sqliteCountLimit'),
});

export interface WorkerLimits {
  timeoutMs: number;
  memoryMb: number;
  /** Most inspection workers running at once (defaults to `inspectMaxConcurrent` in the app). */
  maxConcurrent?: number;
  limits: InspectLimits;
}

const configuredWorkerLimits = (): WorkerLimits => ({
  timeoutMs: behavior('inspectTimeoutMs'),
  memoryMb: behavior('inspectMemoryLimitMb'),
  maxConcurrent: behavior('inspectMaxConcurrent'),
  limits: inspectLimits(),
});

/** In the main process: for tests, which have no worker bundle. */
export const inProcessInspector: Inspector = (request) => runInspection(request, inspectLimits());

/**
 * Each request in its own worker (`inspect-worker.cjs`), queued behind
 * `inspectMaxConcurrent`. A timeout answers the caller at once; the worker
 * keeps its slot while it stops. `terminate()` cannot interrupt a native call
 * (a runaway SQLite query keeps its thread until the query ends), so a worker
 * still running `inspectTimeoutMs` after it was told to stop counts as stuck
 * and gives up its slot. While `inspectMaxConcurrent` workers are stuck, new
 * requests are refused at once instead of queueing behind them for good.
 */
export function workerInspector(scriptPath: string, read: () => WorkerLimits = configuredWorkerLimits): Inspector {
  /** Workers holding a slot: running, or told to stop and not exited yet. */
  let active = 0;
  /** Workers that did not exit within `inspectTimeoutMs` of being told to stop. */
  let stuck = 0;
  const queue: { run(): void; refuse(): void }[] = [];
  const pump = () => {
    const cap = Math.max(1, read().maxConcurrent ?? 2);
    if (stuck >= cap) {
      for (const waiting of queue.splice(0)) waiting.refuse();
      return;
    }
    while (active < cap && queue.length > 0) queue.shift()!.run();
  };
  return (request) =>
    new Promise<InspectResult>((resolve) => {
      const refuse = () => {
        logDiagnostic('inspect-refused', { kind: request.kind, stuck });
        resolve({ ok: false, reason: 'error', message: 'Earlier file reads are still stopping, so this preview is unavailable for now. Restart Notes App if it lasts.' });
      };
      const run = () => {
        active++;
        const { timeoutMs, memoryMb, limits } = read();
        let worker: Worker;
        try {
          worker = new Worker(scriptPath, {
            workerData: { request, limits },
            resourceLimits: { maxOldGenerationSizeMb: memoryMb },
          });
          worker.unref();
        } catch (error) {
          logDiagnostic('inspect-failed', { kind: request.kind, error });
          // No pump needed: run() is only called from pump's loop, which goes on to the next request.
          active--;
          resolve({ ok: false, reason: 'error', message: error instanceof Error ? error.message : String(error) });
          return;
        }
        let settled = false;
        let isStuck = false;
        let stopTimer: ReturnType<typeof setTimeout> | undefined;
        const finish = (result: InspectResult) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(result);
          void worker.terminate();
          stopTimer = setTimeout(() => {
            logDiagnostic('inspect-stuck', { kind: request.kind, timeoutMs });
            isStuck = true;
            active--;
            stuck++;
            pump();
          }, timeoutMs);
        };
        const timer = setTimeout(() => {
          logDiagnostic('inspect-timeout', { kind: request.kind, timeoutMs });
          finish(tooLarge(`Reading this file took longer than ${timeoutMs / 1000} s. Preview unavailable.`));
        }, timeoutMs);
        worker.once('message', finish);
        worker.once('error', (error: NodeJS.ErrnoException) => {
          logDiagnostic('inspect-failed', { kind: request.kind, error });
          finish(error.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? tooLarge('Reading this file needed more memory than allowed, so it was stopped.')
            : { ok: false, reason: 'error', message: error.message });
        });
        worker.once('exit', (code) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ ok: false, reason: 'error', message: `The file reader stopped unexpectedly (code ${code}).` });
          }
          clearTimeout(stopTimer);
          if (isStuck) stuck--;
          else active--;
          pump();
        });
      };
      queue.push({ run, refuse });
      pump();
    }) as never;
}
