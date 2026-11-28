import type { LineEnding } from '../../contracts/paths';

/**
 * Bytes ↔ text the way every main-process reader and writer does it
 * (VISION Clarification 1, "Line endings and encoding are preserved").
 * Uses only Uint8Array, TextDecoder and TextEncoder, so it runs in any process.
 */
export type Decoded = { kind: 'text'; text: string; bom: boolean; eol: LineEnding } | { kind: 'binary' };

const BOM = [0xef, 0xbb, 0xbf] as const;
/** Bytes inspected for NUL when deciding text vs binary. */
const SNIFF_BYTES = 8192;

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

export function hasBom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && BOM.every((b, i) => bytes[i] === b);
}

/** Binary when a NUL byte appears early or the bytes are not valid UTF-8. */
export function decode(bytes: Uint8Array): Decoded {
  const bom = hasBom(bytes);
  const body = bom ? bytes.subarray(3) : bytes;
  if (body.subarray(0, SNIFF_BYTES).includes(0)) return { kind: 'binary' };
  let text: string;
  try {
    text = decoder.decode(body);
  } catch {
    return { kind: 'binary' };
  }
  return { kind: 'text', text, bom, eol: detectEol(text) };
}

export function encode(text: string, bom: boolean): Uint8Array {
  const body = encoder.encode(text);
  if (!bom) return body;
  const out = new Uint8Array(body.length + 3);
  out.set(BOM, 0);
  out.set(body, 3);
  return out;
}

export function detectEol(text: string): LineEnding {
  let crlf = 0;
  let lf = 0;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    if (i > 0 && text.charCodeAt(i - 1) === 13) crlf++;
    else lf++;
  }
  if (crlf === 0 && lf === 0) return 'none';
  if (crlf === 0) return 'lf';
  return lf === 0 ? 'crlf' : 'mixed';
}
