import type { HistoryLimits } from '../contracts/theme-engine';
import { behavior } from './config';

export const MiB = 1024 * 1024;
export const limitFields = {
  editorMiB: { label: 'Editor undo cache', max: 2048 },
  versionsMiB: { label: 'Saved versions on disk', max: 1048576 },
  operationsMiB: { label: 'Workspace operations', max: 2048 },
  trashMiB: { label: 'Trash snapshots', max: 2048 },
  reviewPaths: { label: 'External changes', max: 100000 },
} as const;
export const limitKeys = Object.keys(limitFields) as (keyof HistoryLimits)[];

export function defaultLimits(): HistoryLimits {
  return {
    editorMiB: behavior('editorHistoryMaxBytes') / MiB,
    versionsMiB: behavior('historyMaxBytes') / MiB,
    operationsMiB: behavior('operationHistoryMaxBytes') / MiB,
    trashMiB: behavior('trashUndoMaxBytes') / MiB,
    reviewPaths: behavior('externalReviewLimit'),
  };
}

export function cleanLimits(input: unknown): HistoryLimits | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const limits = defaultLimits();
  for (const key of limitKeys) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > limitFields[key].max) return undefined;
    limits[key] = value;
  }
  return limits;
}
