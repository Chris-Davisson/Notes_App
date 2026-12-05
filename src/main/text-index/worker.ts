import { parentPort } from 'node:worker_threads';
import { createWorkerCore, type ToWorker } from './worker-core';

/**
 * Block: text-index. The worker thread's entry (`dist-electron/text-index-worker.cjs`,
 * built on its own by `scripts/build-electron.mjs`).
 */
if (parentPort) {
  const port = parentPort;
  const handle = createWorkerCore((message) => port.postMessage(message));
  port.on('message', (message: ToWorker) => handle(message));
}
