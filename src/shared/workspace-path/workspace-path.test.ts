import { describe, expect, it } from 'vitest';
import { WsPathError, isSafeFileName, toWsPath, wsBasename, wsDirname, wsDuplicateName, wsIsWithin, wsJoin, wsPathFromAbsolute, wsPathKey } from '.';

describe('toWsPath', () => {
  it.each([
    ['notes\\a\\b.md', 'notes/a/b.md'],
    ['./notes/./a.md', 'notes/a.md'],
    ['notes//a.md/', 'notes/a.md'],
    ['notes/x/../a.md', 'notes/a.md'],
    ['', ''],
    ['.', ''],
  ])('normalizes %j → %j', (input, expected) => {
    expect(toWsPath(input)).toBe(expected);
  });

  it('NFC-normalizes', () => {
    const decomposed = 'cafe\u0301.md';
    expect(toWsPath(decomposed)).toBe('caf\u00e9.md');
  });

  it('preserves case', () => {
    expect(toWsPath('Notes/README.md')).toBe('Notes/README.md');
  });

  it.each(['../a.md', 'notes/../../a.md', '/etc/passwd', 'C:\\Users\\a.md', 'c:/a.md', '\\\\server\\share\\a.md'])(
    'rejects %j',
    (input) => {
      expect(() => toWsPath(input)).toThrow(WsPathError);
    },
  );
});

describe('wsPathFromAbsolute', () => {
  it('converts Windows paths under the root', () => {
    expect(wsPathFromAbsolute('C:\\Users\\chris\\ws', 'C:\\Users\\chris\\ws\\notes\\a.md', true)).toBe('notes/a.md');
  });
  it('matches the root case-insensitively when the file system is', () => {
    expect(wsPathFromAbsolute('C:\\Users\\Chris\\WS', 'c:\\users\\chris\\ws\\Notes\\A.md', true)).toBe('Notes/A.md');
    expect(wsPathFromAbsolute('/home/c/ws', '/home/c/WS/a.md', false)).toBeNull();
  });
  it('returns the root for the root and null outside it', () => {
    expect(wsPathFromAbsolute('/home/c/ws', '/home/c/ws/', false)).toBe('');
    expect(wsPathFromAbsolute('/home/c/ws', '/home/c/wsx/a.md', false)).toBeNull();
    expect(wsPathFromAbsolute('/home/c/ws', '/home/c/other/a.md', false)).toBeNull();
  });
});

describe('keys and helpers', () => {
  it('case-folds keys only on case-insensitive file systems', () => {
    const p = toWsPath('Notes/A.md');
    expect(wsPathKey(p, true)).toBe('notes/a.md');
    expect(wsPathKey(p, false)).toBe('Notes/A.md');
  });
  it('splits and joins', () => {
    const p = toWsPath('a/b/c.md');
    expect(wsDirname(p)).toBe('a/b');
    expect(wsDirname(toWsPath('c.md'))).toBe('');
    expect(wsBasename(p)).toBe('c.md');
    expect(wsJoin(toWsPath('a'), 'b', 'c.md')).toBe('a/b/c.md');
    expect(() => wsJoin(toWsPath('a'), '..', '..')).toThrow(WsPathError);
  });
  it('checks containment', () => {
    expect(wsIsWithin(toWsPath('a/b/c.md'), toWsPath('a/B'), true)).toBe(true);
    expect(wsIsWithin(toWsPath('a/b/c.md'), toWsPath('a/B'), false)).toBe(false);
    expect(wsIsWithin(toWsPath('a/bc'), toWsPath('a/b'), false)).toBe(false);
    expect(wsIsWithin(toWsPath('a'), toWsPath(''), false)).toBe(true);
  });
});

describe('wsJoin', () => {
  it('joins under the workspace root without a leading slash', () => {
    expect(wsJoin('' as never, 'a.md')).toBe('a.md');
    expect(wsJoin('notes' as never, 'sub', 'b.md')).toBe('notes/sub/b.md');
  });
});

describe('wsDuplicateName', () => {
  it('picks the first free copy name, at the root too', () => {
    const taken = new Set(['a copy.md']);
    expect(wsDuplicateName('a.md' as never, (p) => taken.has(p))).toBe('a copy 2.md');
    expect(wsDuplicateName('dir/README' as never, () => false)).toBe('dir/README copy');
  });
});

describe('isSafeFileName', () => {
  it('accepts normal names and rejects Windows-unsafe or reserved names', () => {
    expect(isSafeFileName('Lecture 1.page')).toBe(true);
    expect(isSafeFileName('My Notes (2026)')).toBe(true);
    expect(isSafeFileName('')).toBe(false);
    expect(isSafeFileName('..')).toBe(false);
    expect(isSafeFileName('a/b')).toBe(false);
    expect(isSafeFileName('a:b')).toBe(false);
    expect(isSafeFileName('note.')).toBe(false);
    expect(isSafeFileName('CON.page')).toBe(false);
    expect(isSafeFileName('nul')).toBe(false);
    expect(isSafeFileName('bad\x07name')).toBe(false);
  });
});

