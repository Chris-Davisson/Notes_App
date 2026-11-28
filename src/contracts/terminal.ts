/**
 * Block: terminal-host (main) and terminal-view (renderer). A terminal tab is
 * a pseudo-terminal in main (node-pty) drawn by xterm.js in the renderer
 * (Phase 7). Main chooses the shell, its arguments, its environment and its
 * folder (the workspace root); the renderer can only start one by tab id, type
 * into it, resize it and close it, so even a compromised renderer cannot name a
 * program to run (decision 5).
 */

/** A terminal's id is its tab's terminal id: a UUID the renderer made. */
export const TERMINAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type TerminalStart =
  | { ok: true; shell: string }
  | {
      ok: false;
      /** `noWorkspace`: no folder is open; `limit`: `terminalMaxSessions` are running; `invalid`: a bad id or size; `failed`: the shell did not start. */
      reason: 'noWorkspace' | 'limit' | 'invalid' | 'failed';
      message?: string;
    };

export interface TerminalInvoke {
  /** Starts the configured shell in the workspace root for this id; a running id is left running (`ok`). */
  'terminal:start': { args: [id: string, cols: number, rows: number]; result: TerminalStart };
  /** Kills the shell (closing its tab, decision 4). Unknown ids are ignored. */
  'terminal:kill': { args: [id: string]; result: void };
}

export interface TerminalSends {
  /** Keystrokes and pastes, as xterm.js reports them. */
  'terminal:input': [id: string, data: string];
  'terminal:resize': [id: string, cols: number, rows: number];
}

export interface TerminalEvents {
  /** Output from the shell. */
  'terminal:data': [id: string, data: string];
  /** The shell exited (by itself, or killed). The tab stays and offers Start. */
  'terminal:exit': [id: string, exitCode: number];
}
