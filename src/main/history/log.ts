import type { HistoryEntry, HistorySource } from '../../contracts/history';
import type { WsPath } from '../../contracts/paths';

/**
 * The per-file JSONL log (VISION Clarification 6, "Storage"). Each line is
 * either an entry `{ time, hash, source, size }` or a path record `{ path }`.
 * The log's file name is a hash of the path, so the path record is what lets
 * Deleted Files and folder moves find a log by path; after a move the new path
 * is appended and the last path record wins. Unparseable lines (a crash
 * mid-append) are skipped.
 */
export interface ParsedLog {
  path: WsPath | null;
  entries: HistoryEntry[];
}

const SOURCES: ReadonlySet<string> = new Set<HistorySource>(['app', 'external', 'restore', 'delete', 'initial', 'local-unsaved']);
const HASH = /^[0-9a-f]{64}$/;

export function isHash(value: string): boolean {
  return HASH.test(value);
}

/** A well-formed entry, or null. */
export function toEntry(value: unknown): HistoryEntry | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.time !== 'number' || typeof v.hash !== 'string' || !isHash(v.hash) || typeof v.source !== 'string' || !SOURCES.has(v.source) || typeof v.size !== 'number') {
    return null;
  }
  return { time: v.time, hash: v.hash, source: v.source as HistorySource, size: v.size };
}

export function parseLog(text: string): ParsedLog {
  const out: ParsedLog = { path: null, entries: [] };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    if (typeof v.path === 'string' && v.hash === undefined) out.path = v.path as WsPath;
    else {
      const entry = toEntry(v);
      if (entry) out.entries.push(entry);
    }
  }
  return out;
}

/**
 * `index.json`: every log in one file, so an open reads one file instead of
 * one per log. A cache of the logs, never the source of truth: it is trusted
 * only when the `index.dirty` marker is absent (see history's BLOCK.md).
 */
export interface Snapshot {
  version: 1;
  logs: { name: string; path: WsPath; entries: HistoryEntry[] }[];
}

export function parseSnapshot(text: string): Snapshot['logs'] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const v = value as Partial<Snapshot> | null;
  if (!v || v.version !== 1 || !Array.isArray(v.logs)) return null;
  const out: Snapshot['logs'] = [];
  for (const l of v.logs as unknown[]) {
    const log = l as Partial<Snapshot['logs'][number]> | null;
    if (!log || typeof log.name !== 'string' || !isHash(log.name) || typeof log.path !== 'string' || !Array.isArray(log.entries)) return null;
    const entries = log.entries.map(toEntry);
    if (entries.some((e) => e === null)) return null;
    out.push({ name: log.name, path: log.path, entries: entries as HistoryEntry[] });
  }
  return out;
}

export function serializeSnapshot(logs: Iterable<{ name: string; path: WsPath; entries: readonly HistoryEntry[] }>): string {
  return JSON.stringify({ version: 1, logs: [...logs].map(({ name, path, entries }) => ({ name, path, entries })) });
}

export const pathLine = (path: WsPath): string => `${JSON.stringify({ path })}\n`;

export const entryLine = (e: HistoryEntry): string => `${JSON.stringify({ time: e.time, hash: e.hash, source: e.source, size: e.size })}\n`;

export function serializeLog(path: WsPath, entries: readonly HistoryEntry[]): string {
  return pathLine(path) + entries.map(entryLine).join('');
}

const DAY_MS = 24 * 60 * 60 * 1000;

const localDay = (time: number): string => {
  const d = new Date(time);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

export interface RetentionRule {
  fullRetentionDays: number;
  dailyRetentionDays: number;
}

/**
 * Entries to keep (VISION Clarification 6, "Retention"): everything younger
 * than `fullRetentionDays`, then the newest entry of each local day up to
 * `dailyRetentionDays`, nothing older. The newest entry always stays, except
 * for a deleted file (newest entry `delete`) past the daily window, whose
 * history is dropped whole. Order is preserved.
 */
export function retain(entries: readonly HistoryEntry[], now: number, rule: RetentionRule): HistoryEntry[] {
  const newest = entries.at(-1);
  if (!newest) return [];
  const fullBefore = now - rule.fullRetentionDays * DAY_MS;
  const dailyBefore = now - rule.dailyRetentionDays * DAY_MS;
  if (newest.source === 'delete' && newest.time < dailyBefore) return [];
  const keep = new Set<HistoryEntry>([newest]);
  const daysSeen = new Set<string>();
  for (let i = entries.length - 2; i >= 0; i--) {
    const e = entries[i]!;
    if (e.time >= fullBefore) keep.add(e);
    else if (e.time >= dailyBefore && !daysSeen.has(localDay(e.time))) {
      daysSeen.add(localDay(e.time));
      keep.add(e);
    }
  }
  return entries.filter((e) => keep.has(e));
}
