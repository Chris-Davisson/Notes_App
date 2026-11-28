import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { LineEnding } from '../../src/contracts';
import { detectEol } from '../../src/shared/md-bridge';

export const CORPUS_DIR = join(import.meta.dirname, '..', '..', 'fixtures', 'md-corpus');
const BOM = [0xef, 0xbb, 0xbf];

export interface CorpusFile {
  name: string;
  bytes: Buffer;
  /** Decoded the way write-path decodes: BOM stripped and recorded. */
  text: string;
  bom: boolean;
  eol: LineEnding;
}

export function corpusFiles(): CorpusFile[] {
  return readdirSync(CORPUS_DIR)
    .filter((f) => f.endsWith('.md') && f !== 'REPORT.md')
    .sort()
    .map((name) => {
      const bytes = readFileSync(join(CORPUS_DIR, name));
      const bom = BOM.every((b, i) => bytes[i] === b);
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(3) : bytes);
      return { name, bytes, text, bom, eol: detectEol(text) };
    });
}

/** Re-encodes the way write-path does. */
export function encode(text: string, bom: boolean): Buffer {
  const body = Buffer.from(text, 'utf8');
  return bom ? Buffer.concat([Buffer.from(BOM), body]) : body;
}
