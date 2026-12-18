import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { behavior } from '../shared/config';

/**
 * Main-process problems (uncaught errors, renderer and helper crashes), one
 * JSON line each, in app data `logs/diagnostics.log`, rolled over to
 * `diagnostics.1.log` at `diagnosticsLogLimitBytes`. Synchronous, so a crash
 * handler can still write, and never throws. Not a block: process glue.
 */
let folder: string | null = null;

/** Where the log goes (app data `logs/`); before this, problems only reach the console. */
export function setDiagnosticsFolder(dir: string): void {
  folder = dir;
}

/** The log file, for messages that point the user at it. */
export function diagnosticsFile(): string | null {
  return folder ? join(folder, 'diagnostics.log') : null;
}

export function logDiagnostic(kind: string, detail: unknown): void {
  console.error(`[${kind}]`, detail);
  const file = diagnosticsFile();
  if (!folder || !file) return;
  try {
    mkdirSync(folder, { recursive: true });
    try {
      if (statSync(file).size > behavior('diagnosticsLogLimitBytes')) renameSync(file, join(folder, 'diagnostics.1.log'));
    } catch {
      // No log yet.
    }
    appendFileSync(file, JSON.stringify({ time: new Date().toISOString(), kind, detail: plain(detail) }) + '\n');
  } catch {
    // Logging must never take the app down.
  }
}

function plain(detail: unknown): unknown {
  return detail instanceof Error ? { name: detail.name, message: detail.message, stack: detail.stack } : detail;
}
