import type { WorkerRequest, WorkerResponse } from '../../contracts/rich-editor';
import MdWorker from './md.worker?worker';

/** Every request but its id. */
type Request = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;
type ResponseTo<Op extends WorkerRequest['op']> = Extract<WorkerResponse, { ok: true; op: Op }>;

/**
 * Block: rich-editor. The app's one md-bridge worker (Phase 4 decision 2),
 * started with the first rich view. The worker answers in request order.
 */
let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve(r: WorkerResponse): void; reject(e: Error): void }>();

function start(): Worker {
  if (worker) return worker;
  const w = new MdWorker();
  w.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const r = event.data;
    const entry = waiting.get(r.id);
    waiting.delete(r.id);
    if (!entry) return;
    if (r.ok) entry.resolve(r);
    else entry.reject(new Error(`md-bridge worker: ${r.error}`));
  };
  w.onerror = (event) => {
    const error = new Error(`md-bridge worker crashed: ${event.message}`);
    for (const entry of waiting.values()) entry.reject(error);
    waiting.clear();
    worker = null;
  };
  worker = w;
  return w;
}

export function request<R extends Request>(req: R): Promise<ResponseTo<R['op']>> {
  const w = start();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (r: WorkerResponse) => void, reject });
    w.postMessage({ ...req, id });
  });
}

/** Starts the worker ahead of the first rich view (a restored session's note), so its load is off `coldStart`'s path. */
export function warmWorker(): void {
  start();
}
