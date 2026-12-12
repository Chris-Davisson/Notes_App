import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { behavior } from '../../shared/config';
import { api } from '../ipc';
import { lengthToken, themeToken } from '../tokens';
import type { Screen, Session } from './sessions';
import './terminal-view.css';

/** The 16 ANSI colours, by xterm.js theme key and token (`--color-terminal-*`, Phase 7 decision 6). */
const ANSI: [keyof ITheme, string][] = [
  ['black', 'terminal-black'],
  ['red', 'terminal-red'],
  ['green', 'terminal-green'],
  ['yellow', 'terminal-yellow'],
  ['blue', 'terminal-blue'],
  ['magenta', 'terminal-magenta'],
  ['cyan', 'terminal-cyan'],
  ['white', 'terminal-white'],
  ['brightBlack', 'terminal-bright-black'],
  ['brightRed', 'terminal-bright-red'],
  ['brightGreen', 'terminal-bright-green'],
  ['brightYellow', 'terminal-bright-yellow'],
  ['brightBlue', 'terminal-bright-blue'],
  ['brightMagenta', 'terminal-bright-magenta'],
  ['brightCyan', 'terminal-bright-cyan'],
  ['brightWhite', 'terminal-bright-white'],
];

/** A token's current value on the root (the theme engine's choice), else the compiled default. */
const live = (group: string, key: string, fallback: () => string) => getComputedStyle(document.documentElement).getPropertyValue(`--${group}-${key}`).trim() || fallback();
const color = (key: string) => live('color', key, () => themeToken('color', key));

function theme(): ITheme {
  const t: ITheme = {
    background: color('bg'),
    foreground: color('text'),
    cursor: color('accent'),
    cursorAccent: color('bg'),
    selectionBackground: color('terminal-selection'),
    scrollbarSliderBackground: color('scrollbar-thumb'),
    scrollbarSliderHoverBackground: color('scrollbar-thumb-hover'),
    scrollbarSliderActiveBackground: color('scrollbar-thumb-active'),
  };
  for (const [k, token] of ANSI) (t as Record<string, string>)[k] = color(token);
  return t;
}

const font = () => ({
  fontFamily: live('font', 'mono', () => themeToken('font', 'mono')),
  fontSize: Number.parseFloat(live('font', 'size-md', () => String(lengthToken('font', 'size-md')))),
});

/** The screen kept in the session while its tab lives: the terminal, its fit addon, and the element it draws in. */
interface XtermScreen extends Screen {
  term: Terminal;
  fit: FitAddon;
}

function createScreen(session: Session): XtermScreen {
  const term = new Terminal({ ...font(), theme: theme(), scrollback: behavior('terminalScrollback'), cursorBlink: true, allowProposedApi: false });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.onData((data) => api.send('terminal:input', session.id, data));
  term.onResize(({ cols, rows }) => {
    if (session.state === 'running') api.send('terminal:resize', session.id, cols, rows);
  });
  // Ctrl+C copies when text is selected (else it interrupts); Ctrl+Shift+C/V copy and paste, as Windows Terminal does.
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown' || !e.ctrlKey || e.altKey || e.metaKey) return true;
    const key = e.key.toLowerCase();
    if (key === 'c' && (e.shiftKey || term.hasSelection())) {
      if (term.hasSelection()) void navigator.clipboard.writeText(term.getSelection());
      term.clearSelection();
      e.preventDefault();
      return false;
    }
    // Leave Ctrl+V to the browser's paste event, which xterm.js turns into input.
    if (key === 'v') return false;
    return true;
  });
  return { term, fit, write: (data) => term.write(data), dispose: () => term.dispose() };
}

export interface TerminalViewProps {
  session: Session;
  /** The user just opened this tab: it takes focus. */
  autoFocus: boolean;
}

/**
 * A terminal tab (Phase 7): the session's xterm.js screen, moved into this
 * view each time it mounts. A new tab (the button, Ctrl+`, a split) starts its
 * shell at once; a tab restored with the session shows Start, so no shell runs
 * until it is asked for (decision 5).
 */
export function TerminalView({ session, autoFocus }: TerminalViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const state = useSyncExternalStore(
    (l) => session.subscribe(l),
    () => session.state,
  );

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let screen = session.screen as XtermScreen | null;
    if (!screen) {
      screen = createScreen(session);
      session.screen = screen;
      screen.term.open(el);
      for (const data of session.takePending()) screen.term.write(data);
    } else if (screen.term.element) {
      el.appendChild(screen.term.element);
    }
    const { term, fit } = screen;
    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (el.clientWidth > 0 && el.clientHeight > 0) fit.fit();
      });
    };
    refit();
    term.refresh(0, term.rows - 1);
    const resized = new ResizeObserver(refit);
    resized.observe(el);
    // The theme engine changes the root's data-theme and inline custom properties; the terminal follows.
    const themed = new MutationObserver(() => {
      term.options.theme = theme();
      Object.assign(term.options, font());
      refit();
    });
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] });
    if (autoFocus) term.focus();
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      themed.disconnect();
    };
  }, [session, autoFocus]);

  useEffect(() => {
    const screen = session.screen as XtermScreen | null;
    if (screen && !session.restored && session.state === 'idle') void session.start(screen.term.cols, screen.term.rows);
  }, [session]);

  useEffect(() => {
    if (state !== 'running') return;
    const screen = session.screen as XtermScreen | null;
    if (screen) api.send('terminal:resize', session.id, screen.term.cols, screen.term.rows);
  }, [session, state]);

  const start = () => {
    const screen = session.screen as XtermScreen | null;
    if (!screen) return;
    if (state !== 'idle') screen.term.reset();
    void session.start(screen.term.cols, screen.term.rows).then(() => screen.term.focus());
  };

  return (
    <div className="terminal-view" data-testid="terminal-view" data-state={state}>
      <div className="terminal-view__screen" ref={host} />
      {state !== 'running' && state !== 'starting' && (
        <div className="terminal-view__bar">
          <span>{state === 'idle' ? 'Terminal' : (session.message ?? '')}</span>
          <button type="button" className="terminal-view__start" data-testid="terminal-start" onClick={start}>
            {state === 'idle' ? 'Start' : 'Restart'}
          </button>
        </div>
      )}
    </div>
  );
}
