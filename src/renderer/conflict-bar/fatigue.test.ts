import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { createConflictFatigue } from './fatigue';

const COUNT = 3;
const WINDOW = 60_000;
const QUIET = 30_000;
const a = 'notes/a.md' as WsPath;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const make = () => createConflictFatigue({ count: COUNT, windowMs: WINDOW, quietMs: QUIET, caseInsensitive: true });

describe('conflict-bar fatigue', () => {
  it('collapses after the configured number of conflicts on one file within the window', () => {
    const f = make();
    const changes = vi.fn();
    f.subscribe(changes);
    f.onConflict(a);
    vi.advanceTimersByTime(10_000);
    f.onConflict(a);
    expect(f.isCollapsed(a)).toBe(false);
    vi.advanceTimersByTime(10_000);
    f.onConflict('NOTES/A.md' as WsPath); // Same file on a case-insensitive file system.
    expect(f.isCollapsed(a)).toBe(true);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(f.isCollapsed('b.md' as WsPath)).toBe(false);
  });

  it('does not collapse when the conflicts are spread wider than the window', () => {
    const window = 10_000;
    const f = createConflictFatigue({ count: COUNT, windowMs: window, quietMs: QUIET, caseInsensitive: false });
    for (let i = 0; i < COUNT; i++) {
      f.onConflict(a);
      vi.advanceTimersByTime(window * 0.6); // Busy (under the quiet period), but only two fit one window.
    }
    expect(f.isCollapsed(a)).toBe(false);
    f.onConflict(a);
    f.onConflict(a);
    expect(f.isCollapsed(a)).toBe(true);
  });

  it('brings the full bar back after the quiet period and starts counting afresh', () => {
    const f = make();
    for (let i = 0; i < COUNT; i++) f.onConflict(a);
    expect(f.isCollapsed(a)).toBe(true);
    vi.advanceTimersByTime(QUIET - 1);
    f.onConflict(a); // Still busy: the quiet period restarts.
    vi.advanceTimersByTime(QUIET - 1);
    expect(f.isCollapsed(a)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(f.isCollapsed(a)).toBe(false);
    f.onConflict(a);
    expect(f.isCollapsed(a)).toBe(false);
  });

  it('expands on request', () => {
    const f = make();
    for (let i = 0; i < COUNT; i++) f.onConflict(a);
    f.expand(a);
    expect(f.isCollapsed(a)).toBe(false);
  });
});
