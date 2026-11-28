import { describe, expect, it } from 'vitest';
import type { HistoryEntry, HistorySource } from '../../contracts/history';
import { parseLog, retain, serializeLog } from './log';
import type { WsPath } from '../../contracts/paths';

const DAY = 24 * 60 * 60 * 1000;
/** Local noon, so day boundaries do not depend on the time zone. */
const NOW = new Date(2027, 0, 15, 12).getTime();
const RULE = { fullRetentionDays: 7, dailyRetentionDays: 90 };
const hash = (n: number) => n.toString(16).padStart(64, '0');
const at = (daysAgo: number, n: number, source: HistorySource = 'app'): HistoryEntry => ({ time: NOW - daysAgo * DAY, hash: hash(n), source, size: 1 });

describe('history log', () => {
  it('round-trips entries, keeps the last path record, and skips a torn last line', () => {
    const text = serializeLog('a.md' as WsPath, [at(1, 1), at(0, 2, 'external')]) + '{"path":"b/a.md"}\n{"time":1,"ha';
    const parsed = parseLog(text);
    expect(parsed.path).toBe('b/a.md');
    expect(parsed.entries).toEqual([at(1, 1), at(0, 2, 'external')]);
  });

  it('keeps everything for 7 days, the newest per day to 90, and nothing older except the newest entry', () => {
    // Chronological. 40.01 and 40 days ago share a local day; only the later one stays.
    const entries = [at(200, 1), at(40.01, 3), at(40, 2), at(39, 4), at(6, 5), at(5.99, 6), at(1, 7)];
    expect(retain(entries, NOW, RULE).map((e) => e.hash)).toEqual([hash(2), hash(4), hash(5), hash(6), hash(7)]);
    expect(retain([at(500, 1)], NOW, RULE)).toEqual([at(500, 1)]);
  });

  it('drops a deleted file whole once its delete is past the daily window', () => {
    expect(retain([at(120, 1), at(100, 1, 'delete')], NOW, RULE)).toEqual([]);
    expect(retain([at(120, 1), at(80, 1, 'delete')], NOW, RULE)).toEqual([at(80, 1, 'delete')]);
  });
});
