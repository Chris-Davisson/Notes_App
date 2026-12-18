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
  limits: InspectLimits;
}

const configuredWorkerLimits = (): WorkerLimits => ({
  timeoutMs: behavior('inspectTimeoutMs'),
  memoryMb: behavior('inspectMemoryLimitMb'),
  limits: inspectLimits(),
});

/** In the main process: for tests, which have no worker bundle. */
export const inProcessInspector: Inspector = (request) => runInspection(request, inspectLimits());

/**
 * Each request in its own worker (`inspect-worker.cjs`), ended after
 * `inspectTimeoutMs` or when it needs more than `inspectMemoryLimitMb`, so a
 * damaged or hostile file cannot stall or crash the app.
 */
export function workerInspector(scriptPath: string, read: () => WorkerLimits = configuredWorkerLimits): Inspector {
  return (request) =>
    new Promise<InspectResult>((resolve) => {
      const { timeoutMs, memoryMb, limits } = read();
      const worker = new Worker(scriptPath, {
        workerData: { request, limits },
        resourceLimits: { maxOldGenerationSizeMb: memoryMb },
      });
      let settled = false;
      const finish = (result: InspectResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate();
        resolve(result);
      };
      const timer = setTimeout(() => {
        logDiagnostic('inspect-timeout', { kind: request.kind, timeoutMs });
        finish(tooLarge(`Reading this file took longer than ${Math.round(timeoutMs / 1000)} s, so it was stopped.`));
      }, timeoutMs);
      worker.once('message', finish);
      worker.once('error', (error: NodeJS.ErrnoException) => {
        logDiagnostic('inspect-failed', { kind: request.kind, error });
        finish(error.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? tooLarge('Reading this file needed more memory than allowed, so it was stopped.')
          : { ok: false, reason: 'error', message: error.message });
      });
      worker.once('exit', (code) => finish({ ok: false, reason: 'error', message: `The file reader stopped unexpectedly (code ${code}).` }));
    }) as never;
}
