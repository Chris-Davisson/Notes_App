import type { BrowserWindow, Rectangle } from 'electron';
import { behavior } from '../shared/config';
import { writeJsonAtomic } from './app-data';

/**
 * The window's size, place and maximized state across launches, in app data
 * `window-state.json` (docs/RELEASE.md, runtime resilience). Not a block:
 * process glue like app state.
 */
export interface WindowPlacement {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export const DEFAULT_WINDOW: Readonly<WindowPlacement> = { width: 1440, height: 900 };
/** The least of the title bar that must land on a display for a saved place to count. */
const VISIBLE_STRIP = 64;
const MIN_WIDTH = 200;
const MIN_HEIGHT = 150;

const whole = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : undefined);

/**
 * Where to open, from what was saved and the displays connected now: the
 * saved place when its title bar is on a display (shrunk and nudged to fit
 * it), else the saved size, fitted to the main display and centred. Anything
 * unusable gives the default size.
 */
export function placeWindow(saved: unknown, workAreas: readonly Rectangle[]): WindowPlacement {
  const v = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {};
  const width = whole(v.width);
  const height = whole(v.height);
  if (width === undefined || height === undefined || width < MIN_WIDTH || height < MIN_HEIGHT) return { ...DEFAULT_WINDOW };
  const maximized = v.maximized === true ? { maximized: true } : {};
  const x = whole(v.x);
  const y = whole(v.y);
  const home = x !== undefined && y !== undefined
    ? workAreas.find((a) => Math.min(x + width, a.x + a.width) - Math.max(x, a.x) >= VISIBLE_STRIP
      && y + VISIBLE_STRIP > a.y && y < a.y + a.height - VISIBLE_STRIP)
    : undefined;
  const area = home ?? workAreas[0];
  if (!area) return { width, height, ...maximized };
  const fitted = { width: Math.min(width, area.width), height: Math.min(height, area.height) };
  if (!home || x === undefined || y === undefined) return { ...fitted, ...maximized };
  return {
    x: Math.min(Math.max(x, area.x), area.x + area.width - fitted.width),
    y: Math.min(Math.max(y, area.y), area.y + area.height - fitted.height),
    ...fitted,
    ...maximized,
  };
}

/** Saves the window's normal (unmaximized) bounds and maximized state as they change, and on close. */
export function trackWindowPlacement(win: BrowserWindow, file: string): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    if (win.isDestroyed()) return;
    const placement: WindowPlacement = { ...win.getNormalBounds(), ...(win.isMaximized() ? { maximized: true } : {}) };
    void writeJsonAtomic(file, placement).catch((error: unknown) => console.warn('window state could not be saved', error));
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(save, behavior('windowStateDebounceMs'));
  };
  win.on('resize', soon);
  win.on('move', soon);
  win.on('maximize', save);
  win.on('unmaximize', save);
  win.on('close', save);
}
