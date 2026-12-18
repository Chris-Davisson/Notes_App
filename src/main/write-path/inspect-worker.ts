import { parentPort, workerData } from 'node:worker_threads';
import { type InspectLimits, type InspectRequest, runInspection } from './inspect-core';

/** One inspection per worker: `inspect.ts` starts it with a time and memory limit and ends it after the reply. */
const { request, limits } = workerData as { request: InspectRequest; limits: InspectLimits };
void runInspection(request, limits).then((result) => parentPort?.postMessage(result));
