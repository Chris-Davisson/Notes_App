/// <reference lib="webworker" />
import type { WorkerRequest } from '../../contracts/rich-editor';
import { answer } from './worker-core';

/** Block: rich-editor. md-bridge's worker (Phase 4 decision 2); `worker-core.ts` does the work. */
self.onmessage = (event: MessageEvent<WorkerRequest>) => self.postMessage(answer(event.data));
