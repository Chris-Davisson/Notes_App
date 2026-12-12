import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../../contracts/history';
import type { WsPath } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import { addChanges, emptyReview, initialVersion, markReviewed } from './external-changes';

function event(path: string, type: FileChange['type'] = 'update', kind: 'file' | 'dir' = 'file'): FileChange {
  if (type === 'delete') return { type, path: path as WsPath };
  return { type, stat: { path: path as WsPath, kind, mtimeMs: 1, size: 1 } };
}

describe('external change review', () => {
  it('groups nearby ticks, preserves a creation followed by edits, and ignores directory metadata', () => {
    const first = addChanges(emptyReview, [event('notes', 'create', 'dir'), event('notes/a.md', 'create')], 100, 10, 5);
    const next = addChanges(first, [event('notes/a.md'), event('b.md', 'delete')], 110, 10, 5);
    expect(next.batches).toHaveLength(1);
    expect(next.batches[0]?.items).toEqual([
      { path: 'b.md', kind: 'delete', reviewed: false },
      { path: 'notes/a.md', kind: 'create', reviewed: false },
    ]);
    expect(addChanges(next, [event('notes', 'update', 'dir')], 120, 10, 5)).toBe(next);
    const later = addChanges(next, [event('c.md')], 121, 10, 5);
    expect(later.batches.map((batch) => batch.time)).toEqual([121, 110]);
  });

  it('reviews a single path and reopens it if that file changes again', () => {
    const first = addChanges(emptyReview, [event('a.md'), event('b.md')], 0, 10, 5);
    const target = first.batches[0]!.items[0]!;
    const reviewed = markReviewed(first, target, true);
    expect(reviewed.batches[0]!.items.map((item) => item.reviewed)).toEqual([true, false]);
    const later = addChanges(reviewed, [event(target.path, 'delete')], 30, 10, 5);
    const staleClick = markReviewed(later, target, true);
    expect(staleClick.batches.flatMap((b) => b.items)).toEqual([
      { path: target.path, kind: 'delete', reviewed: false },
      { path: 'a.md', kind: 'update', reviewed: false },
    ]);
  });

  it('keeps the latest event per path and bounds both bursts and the full session', () => {
    const first = addChanges(emptyReview, [event('1'), event('2'), event('3'), event('2', 'delete')], 0, 10, 2);
    expect(first.batches[0]!.items.map((item) => item.path)).toEqual(['2', '3']);
    expect(first.truncated).toBe(true);
    const next = addChanges(first, [event('2', 'create'), event('4')], 50, 10, 2);
    expect(next.batches).toHaveLength(1);
    expect(next.batches[0]!.items.map((item) => item.kind)).toEqual(['update', 'create']);
    expect(next.truncated).toBe(true);
    const duplicate = addChanges(emptyReview, [event('1'), event('1'), event('2')], 0, 10, 2);
    expect(duplicate.truncated).toBe(false);
    expect(addChanges(duplicate, [event('3')], 50, 10, 2).truncated).toBe(true);
  });

  it('defaults the diff to the prior disk version and keeps explicit draft review separate', () => {
    const external: HistoryEntry = { source: 'external', time: 4, hash: 'new', size: 3 };
    const draft: HistoryEntry = { source: 'local-unsaved', time: 3, hash: 'draft', size: 5 };
    const previous: HistoryEntry = { source: 'app', time: 2, hash: 'old', size: 3 };
    const entries = [external, draft, previous];
    expect(initialVersion(entries)).toBe(previous);
    expect(initialVersion(entries, true)).toBe(draft);
    expect(initialVersion([draft, external, previous])).toBe(previous);
    expect(initialVersion([external])).toBe(external);
    expect(initialVersion([])).toBeUndefined();
    const removed: HistoryEntry = { ...previous, source: 'delete' };
    expect(initialVersion([removed, previous])).toBe(removed);
  });
});
