import { describe, expect, it } from 'vitest';
import type { NotesApi } from '../../contracts/ipc';
import { createTerminalSessions } from './sessions';

function fakeApi(start: unknown = { ok: true, shell: 'pwsh' }) {
  const calls: unknown[][] = [];
  const listeners = new Map<string, (...a: unknown[]) => void>();
  const api = {
    invoke: async (...args: unknown[]) => {
      calls.push(args);
      return args[0] === 'terminal:start' ? start : undefined;
    },
    on: (channel: string, l: (...a: unknown[]) => void) => {
      listeners.set(channel, l);
      return () => listeners.delete(channel);
    },
    send: () => {},
  } as unknown as NotesApi;
  return { api, calls, fire: (channel: string, ...a: unknown[]) => listeners.get(channel)?.(...a) };
}

describe('terminal sessions', () => {
  it('keeps a fast exit visible when the start reply arrives later and allows restart', async () => {
    const { api, fire } = fakeApi();
    const sessions = createTerminalSessions(api);
    sessions.connect();
    const session = sessions.session('short');
    const started = session.start(80, 24);
    fire('terminal:exit', 'short', 0);
    await started;
    expect(session.state).toBe('exited');
    expect(session.message).toContain('code 0');
    await session.start(80, 24);
    expect(session.state).toBe('running');
  });

  it('starts a shell, holds output until a screen exists, and marks an exit', async () => {
    const { api, calls, fire } = fakeApi();
    const t = createTerminalSessions(api);
    t.connect();
    const s = t.session('a');
    expect(s.state).toBe('idle');
    await s.start(80, 24);
    expect(calls).toEqual([['terminal:start', 'a', 80, 24]]);
    expect(s.state).toBe('running');
    fire('terminal:data', 'a', 'one');
    expect(s.takePending()).toEqual(['one']);
    const written: string[] = [];
    s.screen = { write: (d) => written.push(d), dispose: () => {} };
    fire('terminal:data', 'a', 'two');
    fire('terminal:exit', 'a', 2);
    expect(written).toEqual(['two', '\r\n[Process exited with code 2]\r\n']);
    expect(s.state).toBe('exited');
  });

  it('kills the shells of tabs that are gone, and only running ones', async () => {
    const { api, calls } = fakeApi();
    const t = createTerminalSessions(api);
    let disposed = 0;
    const a = t.session('a');
    await a.start(80, 24);
    a.screen = { write: () => {}, dispose: () => disposed++ };
    t.session('b');
    t.retain(new Set(['b']));
    t.retain(new Set());
    expect(calls.filter((c) => c[0] === 'terminal:kill')).toEqual([['terminal:kill', 'a']]);
    expect(disposed).toBe(1);
    expect(t.session('a')).not.toBe(a);
  });

  it('says why a start failed', async () => {
    const { api } = fakeApi({ ok: false, reason: 'limit' });
    const s = createTerminalSessions(api).session('a');
    await s.start(80, 24);
    expect(s.state).toBe('failed');
    expect(s.message).toMatch(/Too many terminals/);
  });

  it('marks restored terminals', () => {
    const t = createTerminalSessions(fakeApi().api);
    t.markRestored(['a']);
    expect(t.session('a').restored).toBe(true);
    expect(t.session('b').restored).toBe(false);
  });
});
