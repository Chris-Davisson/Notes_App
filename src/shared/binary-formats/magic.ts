/**
 * Universal binary signature identification, Shannon entropy, printable string
 * extraction, and multi-type byte decoding at any cursor offset. Pure and
 * process-agnostic.
 */

export interface BinarySignature {
  format: string;
  category: 'image' | 'archive' | 'executable' | 'database' | 'audio' | 'video' | 'document' | 'font' | 'wasm' | 'binary';
  detail: string;
  /** Shannon entropy in bits per byte (0..8). */
  entropy: number;
}

export interface ExtractedString {
  offset: number;
  text: string;
}

export interface OffsetInspection {
  offset: number;
  hex: string;
  bits: string;
  uint8: number;
  int8: number;
  uint16LE: number | null;
  uint16BE: number | null;
  int16LE: number | null;
  uint32LE: number | null;
  uint32BE: number | null;
  int32LE: number | null;
  float32LE: number | null;
  float64LE: number | null;
  ascii: string;
}

const startsWith = (b: Uint8Array, seq: readonly number[], at = 0): boolean => {
  if (b.length < at + seq.length) return false;
  for (let i = 0; i < seq.length; i++) if (b[at + i] !== seq[i]) return false;
  return true;
};

const asciiSlice = (b: Uint8Array, start: number, end: number): string => {
  let out = '';
  const stop = Math.min(b.length, end);
  for (let i = start; i < stop; i++) {
    const c = b[i]!;
    out += c >= 32 && c <= 126 ? String.fromCharCode(c) : '.';
  }
  return out;
};

export function shannonEntropy(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < bytes.length; i++) counts[bytes[i]!]!++;
  let h = 0;
  const n = bytes.length;
  for (let i = 0; i < 256; i++) {
    const c = counts[i]!;
    if (c > 0) {
      const p = c / n;
      h -= p * Math.log2(p);
    }
  }
  return Math.round(h * 100) / 100;
}

export function identifyBinary(bytes: Uint8Array, totalSize = bytes.length): BinarySignature {
  const entropy = shannonEntropy(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    const w = bytes.length >= 24 ? view.getUint32(16, false) : 0;
    const h = bytes.length >= 24 ? view.getUint32(20, false) : 0;
    return { format: 'PNG Image', category: 'image', detail: w && h ? `${w} × ${h} IHDR` : 'Portable Network Graphics', entropy };
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { format: 'JPEG Image', category: 'image', detail: 'Joint Photographic Experts Group', entropy };
  }
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) {
    return { format: 'GIF Image', category: 'image', detail: asciiSlice(bytes, 0, 6), entropy };
  }
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && asciiSlice(bytes, 8, 12) === 'WEBP') {
    return { format: 'WebP Image', category: 'image', detail: 'RIFF WebP container', entropy };
  }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { format: 'PDF Document', category: 'document', detail: asciiSlice(bytes, 0, 8), entropy };
  }
  if (startsWith(bytes, [0x00, 0x61, 0x73, 0x6d])) {
    const ver = bytes.length >= 8 ? view.getUint32(4, true) : 1;
    return { format: 'WebAssembly Binary', category: 'wasm', detail: `WASM binary version ${ver}`, entropy };
  }
  if (asciiSlice(bytes, 0, 16) === 'SQLite format 3.') {
    const pageSize = bytes.length >= 18 ? view.getUint16(16, false) : 0;
    return { format: 'SQLite 3 Database', category: 'database', detail: `Page size ${pageSize === 1 ? 65536 : pageSize} bytes`, entropy };
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) {
    return { format: 'ZIP / PK Container', category: 'archive', detail: 'ZIP, Office Open XML, JAR, EPUB, or Wheel', entropy };
  }
  if (startsWith(bytes, [0x1f, 0x8b])) {
    return { format: 'GZIP Compressed Stream', category: 'archive', detail: 'RFC 1952 DEFLATE stream', entropy };
  }
  if (bytes.length >= 262 && asciiSlice(bytes, 257, 262) === 'ustar') {
    return { format: 'POSIX TAR Archive', category: 'archive', detail: 'USTAR tape archive', entropy };
  }
  if (startsWith(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { format: '7-Zip Archive', category: 'archive', detail: 'LZMA/7z container', entropy };
  }
  if (startsWith(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) {
    return { format: 'RAR Archive', category: 'archive', detail: 'Roshal Archive', entropy };
  }
  if (startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46])) {
    const bits = bytes[4] === 2 ? '64-bit' : '32-bit';
    const endian = bytes[5] === 2 ? 'MSB' : 'LSB';
    return { format: 'ELF Executable / Shared Object', category: 'executable', detail: `${bits} ${endian}`, entropy };
  }
  if (
    startsWith(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWith(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWith(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWith(bytes, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    const universal = startsWith(bytes, [0xca, 0xfe, 0xba, 0xbe]);
    return {
      format: universal ? 'Mach-O Universal / Java Class' : 'Mach-O Binary',
      category: 'executable',
      detail: universal ? 'Fat binary or JVMCAFEBABE' : 'macOS / iOS native binary',
      entropy,
    };
  }
  if (startsWith(bytes, [0x4d, 0x5a])) {
    return { format: 'Windows PE / MZ Executable', category: 'executable', detail: 'DOS/PE header (EXE / DLL)', entropy };
  }
  if (startsWith(bytes, [0x66, 0x4c, 0x61, 0x43])) {
    return { format: 'FLAC Audio', category: 'audio', detail: 'Free Lossless Audio Codec', entropy };
  }
  if (startsWith(bytes, [0x4f, 0x67, 0x67, 0x53])) {
    return { format: 'Ogg Container', category: 'audio', detail: 'Ogg Vorbis / Opus stream', entropy };
  }
  if (startsWith(bytes, [0x49, 0x44, 0x33]) || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0)) {
    return { format: 'MP3 Audio', category: 'audio', detail: startsWith(bytes, [0x49, 0x44, 0x33]) ? 'ID3v2 tagged MPEG audio' : 'MPEG audio frame', entropy };
  }
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && asciiSlice(bytes, 8, 12) === 'WAVE') {
    return { format: 'WAV Audio', category: 'audio', detail: 'RIFF PCM / WAVE audio', entropy };
  }
  if (bytes.length >= 12 && asciiSlice(bytes, 4, 8) === 'ftyp') {
    return { format: 'ISO Base Media (MP4 / MOV / AVIF)', category: 'video', detail: `Brand ${asciiSlice(bytes, 8, 12).trim()}`, entropy };
  }
  if (startsWith(bytes, [0x77, 0x4f, 0x46, 0x46]) || startsWith(bytes, [0x77, 0x4f, 0x46, 0x32])) {
    return { format: bytes[3] === 0x32 ? 'WOFF2 Web Font' : 'WOFF Web Font', category: 'font', detail: 'Compressed OpenType/TrueType font', entropy };
  }
  if (startsWith(bytes, [0x00, 0x01, 0x00, 0x00]) || asciiSlice(bytes, 0, 4) === 'OTTO') {
    return { format: asciiSlice(bytes, 0, 4) === 'OTTO' ? 'OpenType Font (CFF)' : 'TrueType Font', category: 'font', detail: 'SFNT font table directory', entropy };
  }
  if (bytes.length >= 84) {
    const tris = view.getUint32(80, true);
    if (tris > 0 && 84 + tris * 50 === totalSize) {
      return { format: 'Binary STL 3D Mesh', category: 'binary', detail: `${tris.toLocaleString()} triangles`, entropy };
    }
  }
  return {
    format: 'Binary Data',
    category: 'binary',
    detail: entropy > 7.4 ? 'High entropy (compressed or encrypted)' : `${totalSize.toLocaleString()} bytes`,
    entropy,
  };
}

export function extractStrings(bytes: Uint8Array, minLength = 4, limit = 500): ExtractedString[] {
  const out: ExtractedString[] = [];
  let start = -1;
  let current = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    const printable = (b >= 32 && b <= 126) || b === 9;
    if (printable) {
      if (start < 0) start = i;
      current += String.fromCharCode(b);
    } else {
      if (current.length >= minLength) {
        out.push({ offset: start, text: current.slice(0, 240) });
        if (out.length >= limit) return out;
      }
      start = -1;
      current = '';
    }
  }
  if (current.length >= minLength && out.length < limit) out.push({ offset: start, text: current.slice(0, 240) });
  return out;
}

export function inspectOffset(bytes: Uint8Array, offset: number): OffsetInspection | null {
  if (offset < 0 || offset >= bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rem = bytes.length - offset;
  const b = bytes[offset]!;
  return {
    offset,
    hex: `0x${b.toString(16).padStart(2, '0').toUpperCase()}`,
    bits: b.toString(2).padStart(8, '0'),
    uint8: b,
    int8: view.getInt8(offset),
    uint16LE: rem >= 2 ? view.getUint16(offset, true) : null,
    uint16BE: rem >= 2 ? view.getUint16(offset, false) : null,
    int16LE: rem >= 2 ? view.getInt16(offset, true) : null,
    uint32LE: rem >= 4 ? view.getUint32(offset, true) : null,
    uint32BE: rem >= 4 ? view.getUint32(offset, false) : null,
    int32LE: rem >= 4 ? view.getInt32(offset, true) : null,
    float32LE: rem >= 4 ? Number(view.getFloat32(offset, true).toPrecision(6)) : null,
    float64LE: rem >= 8 ? Number(view.getFloat64(offset, true).toPrecision(8)) : null,
    ascii: b >= 32 && b <= 126 ? String.fromCharCode(b) : '·',
  };
}
