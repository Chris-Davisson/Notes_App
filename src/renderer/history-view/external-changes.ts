import type { HistoryEntry } from '../../contracts/history';
import type { WsPath } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';

export interface ExternalChange {
  path: WsPath;
  kind: FileChange['type'];
  reviewed: boolean;
}

interface ChangeBatch {
  started: number;
  time: number;
  items: ExternalChange[];
}

export interface ChangeReview {
  batches: ChangeBatch[];
  truncated: boolean;
}

export const emptyReview: ChangeReview = { batches: [], truncated: false };

/**
 * Merge nearby watcher ticks. Each path appears once at its most recent position.
 * A second edit must re-open review even if a previous version was acknowledged.
 * Only metadata is retained here. The history service owns all file versions.
 */
export function addChanges(state: ChangeReview, changes: FileChange[], now: number, groupMs: number, limit: number): ChangeReview {
  const latest = state.batches[0];
  const join = latest && now >= latest.time && now - latest.time <= groupMs;
  const previous = new Map(join ? latest.items.map((item) => [item.path, item.kind]) : []);
  const incoming = new Map<WsPath, ExternalChange>();
  for (const change of changes) {
    if (change.type !== 'delete' && change.stat.kind === 'dir') continue;
    const path = change.type === 'delete' ? change.path : change.stat.path;
    if (!path) continue;
    const prior = incoming.get(path)?.kind ?? previous.get(path);
    // An editor may create a file and then fill it in on a later tick.
    const kind = change.type === 'update' && prior === 'create' ? 'create' : change.type;
    incoming.delete(path);
    incoming.set(path, { path, kind, reviewed: false });
  }
  if (!incoming.size) return state;
  const newest = [...incoming.values()].reverse();
  const first = { started: join ? latest.started : now, time: now, items: newest.slice(0, limit) };
  const batches = [first];
  let remaining = limit - first.items.length;
  let truncated = state.truncated || newest.length > limit;
  for (const batch of state.batches) {
    const keep = batch.items.filter((item) => !incoming.has(item.path));
    if (keep.length > remaining) truncated = true;
    const items = keep.slice(0, remaining);
    if (!items.length) continue;
    if (join && batch === latest) first.items.push(...items);
    else batches.push({ ...batch, items });
    remaining -= items.length;
  }
  return { batches, truncated };
}

/** A click on an older row must never mark a newer change to the same path as reviewed. */
export function markReviewed(state: ChangeReview, target: ExternalChange, reviewed: boolean): ChangeReview {
  return {
    ...state,
    batches: state.batches.map((batch) => ({
      ...batch,
      items: batch.items.map((item) => item === target ? { ...item, reviewed } : item),
    })),
  };
}

/** Compare the preceding disk version with the external version now on disk. */
export function initialVersion(entries: HistoryEntry[], reviewDraft = false): HistoryEntry | undefined {
  if (reviewDraft) return entries.find((e) => e.source === 'local-unsaved') ?? entries[0];
  const disk = entries.find((e) => e.source !== 'local-unsaved');
  if (disk?.source !== 'external') return entries[0];
  return entries.find((e) => e.source !== 'local-unsaved' && e.hash !== disk.hash) ?? disk;
}
