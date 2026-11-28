import type { HistoryEntry, HistorySource } from '../../contracts/history';

/** History view text (VISION Clarification 6, "UI"). Pure, so it tests without a DOM. */
export const SOURCE_LABELS: Record<HistorySource, string> = {
  app: 'You',
  external: 'External',
  restore: 'Restore',
  initial: 'Initial',
  'local-unsaved': 'Unsaved',
  delete: 'Deleted',
};

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;
const STEP = 1024;

export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= STEP && unit < UNITS.length - 1) {
    value /= STEP;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${UNITS[unit]}`;
}

export function formatTime(time: number): string {
  return new Date(time).toLocaleString();
}

/** Stable identity for a list row: one hash can appear several times in a log. */
export const entryId = (e: HistoryEntry): string => `${e.time}:${e.source}:${e.hash}`;
