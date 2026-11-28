import type { Unsubscribe, WsPath } from '../../contracts/paths';
import { wsPathKey } from '../../shared/workspace-path';

/**
 * Conflict-bar fatigue (VISION Clarification 4): `count` conflicts on one file
 * within `windowMs` collapse its bar to the pane-header indicator; `quietMs`
 * with no further conflict (each one is an external write over unsaved text)
 * brings the full bar back and starts counting afresh. Safe only because
 * buffer-store records `local-unsaved` before every conflict is reported.
 */
export interface FatigueOptions {
  count: number;
  windowMs: number;
  quietMs: number;
  caseInsensitive: boolean;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

interface FileState {
  times: number[];
  collapsed: boolean;
  timer: unknown;
}

export interface ConflictFatigue {
  /** Call on every conflict event. */
  onConflict(path: WsPath): void;
  isCollapsed(path: WsPath): boolean;
  /** Shows the full bar now (the user clicked the indicator). */
  expand(path: WsPath): void;
  subscribe(listener: () => void): Unsubscribe;
  /** Cancels pending timers and forgets counts. Subscribers stay: they own their own subscriptions. */
  dispose(): void;
}

export function createConflictFatigue(options: FatigueOptions): ConflictFatigue {
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const files = new Map<string, FileState>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const key = (path: WsPath) => wsPathKey(path, options.caseInsensitive);

  const reset = (k: string) => {
    const f = files.get(k);
    if (!f) return;
    clearTimer(f.timer);
    files.delete(k);
    if (f.collapsed) notify();
  };

  return {
    onConflict(path) {
      const k = key(path);
      const t = now();
      let f = files.get(k);
      if (!f) files.set(k, (f = { times: [], collapsed: false, timer: null }));
      f.times = [...f.times.filter((x) => t - x < options.windowMs), t];
      clearTimer(f.timer);
      f.timer = setTimer(() => reset(k), options.quietMs);
      if (!f.collapsed && f.times.length >= options.count) {
        f.collapsed = true;
        notify();
      }
    },
    isCollapsed: (path) => files.get(key(path))?.collapsed ?? false,
    expand: (path) => reset(key(path)),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      for (const f of files.values()) clearTimer(f.timer);
      files.clear();
    },
  };
}
