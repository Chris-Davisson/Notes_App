import { describe, expect, it } from 'vitest';
import { pdfPageSizes } from './index';

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
/** Stands in for zlib: a "compressed" stream here is the reversed bytes, so the stream is only readable through it. */
const pack = (s: string) => bytes(s).reverse();
const inflate = (d: Uint8Array) => Uint8Array.from(d).reverse();

describe('pdfPageSizes', () => {
  it('reads page boxes, inherits the tree’s box, applies /Rotate and prefers the CropBox', () => {
    const pdf = [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 /MediaBox [0 0 612 792] >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /Resources << /Font << /F1 6 0 R >> >> >> endobj',
      '4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 >> endobj',
      '5 0 obj << /Resources << >> /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /CropBox [10 10 310 410] >> endobj',
      '%%EOF',
    ].join('\n');
    const sizes = pdfPageSizes(bytes(pdf), inflate)!;
    expect(sizes).toHaveLength(3);
    expect(sizes).toContainEqual({ width: 612, height: 792 });
    expect(sizes).toContainEqual({ width: 842, height: 595 });
    expect(sizes).toContainEqual({ width: 300, height: 400 });
  });

  it('finds pages inside a compressed object stream', () => {
    const inner = '<< /Type /Pages /Kids [4 0 R 5 0 R] /Count 2 >> << /Type /Page /Parent 3 0 R /MediaBox [0 0 400 300] >> << /Type /Page /Parent 3 0 R /MediaBox [0 0 400 300] >>';
    const packed = String.fromCharCode(...pack(inner));
    const pdf = `%PDF-1.5\n2 0 obj << /Type /ObjStm /N 3 /First 0 /Length ${packed.length} /Filter /FlateDecode >>\nstream\n${packed}\nendstream\nendobj\n%%EOF`;
    const sizes = pdfPageSizes(bytes(pdf), inflate);
    expect(sizes).toEqual([
      { width: 400, height: 300 },
      { width: 400, height: 300 },
    ]);
  });

  it('is null for a file with no page', () => {
    expect(pdfPageSizes(bytes('not a pdf at all'), inflate)).toBeNull();
    expect(pdfPageSizes(bytes('%PDF-1.4\n1 0 obj << /Type /Page >> endobj'), inflate)).toBeNull();
  });
});
