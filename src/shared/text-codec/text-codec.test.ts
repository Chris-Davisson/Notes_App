import { describe, expect, it } from 'vitest';
import { decode, detectEol, encode } from '.';

const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : p)));

describe('text-codec', () => {
  it.each([
    ['LF', bytes('a\nb\n'), 'lf', false],
    ['CRLF', bytes('a\r\nb\r\n'), 'crlf', false],
    ['mixed', bytes('a\r\nb\n'), 'mixed', false],
    ['no line ending', bytes('a'), 'none', false],
    ['BOM', bytes([0xef, 0xbb, 0xbf], '# Hi\n'), 'lf', true],
    ['non-ASCII', bytes('日本 — 🚀\n'), 'lf', false],
    ['empty', bytes(), 'none', false],
  ])('round-trips %s byte for byte', (_name, input, eol, bom) => {
    const d = decode(input);
    expect(d).toMatchObject({ kind: 'text', eol, bom });
    if (d.kind !== 'text') return;
    expect(d.text.startsWith('﻿')).toBe(false);
    expect(encode(d.text, d.bom)).toEqual(input);
  });

  it('treats NUL bytes and invalid UTF-8 as binary', () => {
    expect(decode(bytes('PNG', [0, 1, 2]))).toEqual({ kind: 'binary' });
    expect(decode(bytes([0xc3, 0x28]))).toEqual({ kind: 'binary' });
  });

  it('detects line endings', () => {
    expect(detectEol('\r\n\r\n')).toBe('crlf');
    expect(detectEol('x\ny')).toBe('lf');
  });
});
