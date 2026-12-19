import { describe, expect, it } from 'vitest';
import type { HistoryEntry, HistorySource } from '../../contracts/history';
import { parseLog, serializeLog } from './log';
import type { WsPath } from '../../contracts/paths';

const DAY = 24 * 60 * 60 * 1000;
/** Local noon, so day boundaries do not depend on the time zone. */
const NOW = new Date(2027, 0, 15, 12).getTime();
const hash = (n: number) => n.toString(16).padStart(64, '0');
const at = (daysAgo: number, n: number, source: HistorySource = 'app'): HistoryEntry => ({ time: NOW - daysAgo * DAY, hash: hash(n), source, size: 1 });

describe('history log', () => {
  it('round-trips entries, keeps the last path record, and skips a torn last line', () => {
    const text = serializeLog('a.md' as WsPath, [at(1, 1), at(0, 2, 'external')]) + '{"path":"b/a.md"}\n{"time":1,"ha';
    const parsed = parseLog(text);
    expect(parsed.path).toBe('b/a.md');
    expect(parsed.entries).toEqual([at(1, 1), at(0, 2, 'external')]);
  });

  it('preserves old versions and deletion markers in the log', () => {
    const entries = [at(500, 1), at(200, 2), at(200, 3), at(100, 3, 'delete')];
    expect(parseLog(serializeLog('a.md' as WsPath, entries)).entries).toEqual(entries);
  });
});
