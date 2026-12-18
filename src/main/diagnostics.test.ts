import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getConfig } from '../shared/config';
import { diagnosticsFile, logDiagnostic, setDiagnosticsFolder } from './diagnostics';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'diagnostics-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('diagnostics log', () => {
  it('appends one JSON line per problem and rolls over past the limit', async () => {
    setDiagnosticsFolder(join(dir, 'logs'));
    logDiagnostic('uncaughtException', new Error('boom'));
    logDiagnostic('render-process-gone', { reason: 'crashed', exitCode: 5 });
    const lines = (await readFile(diagnosticsFile()!, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.kind)).toEqual(['uncaughtException', 'render-process-gone']);
    expect(lines[0].detail).toMatchObject({ name: 'Error', message: 'boom' });
    expect(lines[1].detail).toEqual({ reason: 'crashed', exitCode: 5 });

    await writeFile(diagnosticsFile()!, 'x'.repeat(getConfig().behavior.diagnosticsLogLimitBytes + 1));
    logDiagnostic('unhandledRejection', 'late');
    expect((await readdir(join(dir, 'logs'))).sort()).toEqual(['diagnostics.1.log', 'diagnostics.log']);
    expect(JSON.parse(await readFile(diagnosticsFile()!, 'utf8')).detail).toBe('late');
  });
});
