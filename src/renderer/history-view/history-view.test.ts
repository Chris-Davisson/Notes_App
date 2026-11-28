import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../../contracts/history';
import { entryId, formatSize, SOURCE_LABELS } from './labels';

describe('history-view labels', () => {
  it('names every source the way the History view shows it', () => {
    expect(SOURCE_LABELS).toEqual({ app: 'You', external: 'External', restore: 'Restore', initial: 'Initial', 'local-unsaved': 'Unsaved', delete: 'Deleted' });
  });

  it('formats sizes and tells repeated hashes apart', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(2048)).toBe('2.0 KB');
    const e: HistoryEntry = { time: 1, hash: 'h', source: 'app', size: 1 };
    expect(entryId(e)).not.toBe(entryId({ ...e, source: 'delete' }));
  });
});
