import type { NotesApi } from '../../contracts/ipc';

/**
 * Block: terminal-view (renderer). The terminal tabs' sessions: which shell is
 * running for each tab's terminal id, and the screen (an xterm.js terminal,
 * made by `TerminalView` in a lazy chunk) that outlives its view. Only the
 * active tab of a pane is mounted, so switching tabs must not lose the screen
 * or the shell; closing the tab loses both (Phase 7 decision 4).
 */
export type SessionState = 'idle' | 'starting' | 'running' | 'exited' | 'failed';

/** What `TerminalView` keeps per session; this module never touches xterm.js. */
export interface Screen {
  write(data: string): void;
  dispose(): void;
}

export interface Session {
  readonly id: string;
  readonly state: SessionState;
  /** The shell main started, once running. */
  readonly shell: string | null;
  /** Why Start failed, or how the shell exited. */
  readonly message: string | null;
  /** The tab came back with the session: it waits for Start (decision 5). */
  readonly restored: boolean;
  screen: Screen | null;
  /** Starts the shell at this size. Does nothing unless idle, exited or failed. */
  start(cols: number, rows: number): Promise<void>;
  subscribe(listener: () => void): () => void;
  /** Output that arrived before the screen existed, handed over once. */
  takePending(): string[];
}

export interface TerminalSessions {
  /** Routes `terminal:data` and `terminal:exit`. Main kills every shell when the workspace closes. */
  connect(): () => void;
  session(id: string): Session;
  /** Kills the shell and drops the screen: the tab closed. */
  close(id: string): void;
  /** Closes every session whose id is not in `keep`. */
  retain(keep: ReadonlySet<string>): void;
  /** These tabs were restored with the session: their terminals wait for Start. */
  markRestored(ids: readonly string[]): void;
}

const START_FAILURES: Record<string, string> = {
  noWorkspace: 'No folder is open.',
  limit: 'Too many terminals are running. Close one first.',
  invalid: 'The terminal could not start.',
  failed: 'The shell did not start.',
};

export function createTerminalSessions(api: NotesApi): TerminalSessions {
  const sessions = new Map<string, SessionImpl>();

  class SessionImpl implements Session {
    state: SessionState = 'idle';
    shell: string | null = null;
    message: string | null = null;
    restored = false;
    screen: Screen | null = null;
    /** Output that arrived before a screen existed. */
    pending: string[] = [];
    private listeners = new Set<() => void>();
    constructor(readonly id: string) {}

    set(state: SessionState, message: string | null = this.message) {
      this.state = state;
      this.message = message;
      for (const l of this.listeners) l();
    }

    write(data: string) {
      if (this.screen) this.screen.write(data);
      else this.pending.push(data);
    }

    async start(cols: number, rows: number) {
      if (this.state === 'starting' || this.state === 'running') return;
      this.set('starting', null);
      const result = await api.invoke('terminal:start', this.id, cols, rows);
      // A very short process can report its exit before the start reply.
      if (sessions.get(this.id) !== this || this.state === 'exited') return;
      if (result.ok) {
        this.shell = result.shell;
        this.set('running', null);
      } else {
        this.set('failed', result.message ?? START_FAILURES[result.reason] ?? null);
      }
    }

    subscribe(listener: () => void) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    takePending() {
      const out = this.pending;
      this.pending = [];
      return out;
    }

    dispose() {
      this.screen?.dispose();
      this.screen = null;
      this.listeners.clear();
    }
  }

  const close = (id: string) => {
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    if (s.state === 'running' || s.state === 'starting') void api.invoke('terminal:kill', id);
    s.dispose();
  };

  return {
    connect() {
      const offData = api.on('terminal:data', (id, data) => sessions.get(id)?.write(data));
      const offExit = api.on('terminal:exit', (id, code) => {
        const s = sessions.get(id);
        if (!s || (s.state !== 'running' && s.state !== 'starting')) return;
        s.write(`\r\n[Process exited with code ${code}]\r\n`);
        s.set('exited', `Exited with code ${code}`);
      });
      return () => {
        offData();
        offExit();
      };
    },
    session(id) {
      let s = sessions.get(id);
      if (!s) {
        s = new SessionImpl(id);
        sessions.set(id, s);
      }
      return s;
    },
    close,
    retain(keep) {
      for (const id of [...sessions.keys()]) if (!keep.has(id)) close(id);
    },
    markRestored(ids) {
      for (const id of ids) {
        const s = this.session(id) as SessionImpl;
        s.restored = true;
      }
    },
  };
}
