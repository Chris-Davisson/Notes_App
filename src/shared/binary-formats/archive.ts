/**
 * Pure archive reader for ZIP containers (.zip, .jar, .whl, .vsix, .apk,
 * .docx, .xlsx, .pptx, .odt, .epub) and TAR / GZIP (.tar, .tgz, .tar.gz, .gz).
 * Inflate callbacks are injected so this module stays pure and testable in any process.
 */

export type InflateFn = (compressed: Uint8Array) => Uint8Array | null;

export interface ArchiveEntryInfo {
  path: string;
  isDir: boolean;
  compressedSize: number;
  uncompressedSize: number;
  mtimeMs: number | null;
  method: string;
}

export interface ArchiveListing {
  format: 'zip' | 'tar' | 'gzip';
  totalEntries: number;
  totalUncompressedBytes: number;
  entries: ArchiveEntryInfo[];
}

const dec = new TextDecoder('utf-8', { fatal: false });

function dosToMs(dosTime: number, dosDate: number): number | null {
  if (!dosDate) return null;
  const year = ((dosDate >> 9) & 0x7f) + 1980;
  const month = ((dosDate >> 5) & 0x0f) - 1;
  const day = dosDate & 0x1f;
  const hour = (dosTime >> 11) & 0x1f;
  const min = (dosTime >> 5) & 0x3f;
  const sec = (dosTime & 0x1f) * 2;
  const t = Date.UTC(year, month, day, hour, min, sec);
  return Number.isFinite(t) ? t : null;
}

function findZipEocd(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) return i;
  }
  return -1;
}

interface ZipRecord extends ArchiveEntryInfo {
  localHeaderOffset: number;
  methodCode: number;
}

function readZipRecords(bytes: Uint8Array): ZipRecord[] | null {
  if (bytes.length < 22) return null;
  const eocd = findZipEocd(bytes);
  if (eocd < 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (cdOffset + cdSize > bytes.length) return null;

  const out: ZipRecord[] = [];
  let pos = cdOffset;
  for (let i = 0; i < count && pos + 46 <= bytes.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const methodCode = view.getUint16(pos + 10, true);
    const modTime = view.getUint16(pos + 12, true);
    const modDate = view.getUint16(pos + 14, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    if (pos + 46 + nameLen > bytes.length) break;
    const rawPath = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen)).replace(/\\/g, '/');
    const isDir = rawPath.endsWith('/');
    const cleanPath = isDir ? rawPath.replace(/\/+$/, '') : rawPath;
    out.push({
      path: cleanPath,
      isDir,
      compressedSize,
      uncompressedSize,
      mtimeMs: dosToMs(modTime, modDate),
      method: methodCode === 0 ? 'Store' : methodCode === 8 ? 'Deflate' : `Method ${methodCode}`,
      localHeaderOffset,
      methodCode,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function readZipEntryData(bytes: Uint8Array, rec: ZipRecord, maxBytes: number, inflateRaw: InflateFn): Uint8Array | null {
  if (rec.isDir || rec.uncompressedSize > maxBytes) return null;
  const off = rec.localHeaderOffset;
  if (off + 30 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(off, true) !== 0x04034b50) return null;
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + rec.compressedSize;
  if (dataEnd > bytes.length) return null;
  const slice = bytes.subarray(dataStart, dataEnd);
  if (rec.methodCode === 0) return slice.slice();
  if (rec.methodCode === 8) {
    const out = inflateRaw(slice);
    return out && out.length <= maxBytes ? out : null;
  }
  return null;
}

interface TarRecord extends ArchiveEntryInfo {
  dataOffset: number;
}

function trimNull(bytes: Uint8Array): string {
  let end = bytes.indexOf(0);
  if (end < 0) end = bytes.length;
  return dec.decode(bytes.subarray(0, end)).trim();
}

function isTarBuffer(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false;
  const magic = trimNull(bytes.subarray(257, 263));
  if (magic.startsWith('ustar')) return true;
  // Classic tar without ustar: check octal size & checksum plausibility.
  const chksumStr = trimNull(bytes.subarray(148, 156));
  if (!/^[0-7]+$/.test(chksumStr)) return false;
  const expected = Number.parseInt(chksumStr, 8);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : bytes[i]!;
  return sum === expected && bytes[0] !== 0;
}

function readTarRecords(bytes: Uint8Array): TarRecord[] | null {
  if (!isTarBuffer(bytes)) return null;
  const out: TarRecord[] = [];
  let pos = 0;
  let longName = '';
  while (pos + 512 <= bytes.length) {
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (bytes[pos + i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;
    const name = trimNull(bytes.subarray(pos, pos + 100));
    const prefix = trimNull(bytes.subarray(pos + 345, pos + 500));
    const sizeOct = trimNull(bytes.subarray(pos + 124, pos + 136));
    const mtimeOct = trimNull(bytes.subarray(pos + 136, pos + 148));
    const typeFlag = bytes[pos + 156]!;
    const size = Number.parseInt(sizeOct || '0', 8) || 0;
    const mtimeSec = Number.parseInt(mtimeOct || '0', 8) || 0;
    const dataOffset = pos + 512;
    const padded = Math.ceil(size / 512) * 512;

    if (typeFlag === 76 /* 'L' GNU LongLink */ && dataOffset + size <= bytes.length) {
      longName = trimNull(bytes.subarray(dataOffset, dataOffset + size));
    } else {
      const full = (longName || (prefix ? `${prefix}/${name}` : name)).replace(/\\/g, '/').replace(/^\.\//, '');
      longName = '';
      const isDir = typeFlag === 53 /* '5' */ || full.endsWith('/');
      const clean = isDir ? full.replace(/\/+$/, '') : full;
      if (clean && typeFlag !== 120 /* pax 'x' */ && typeFlag !== 103 /* pax 'g' */) {
        out.push({
          path: clean,
          isDir,
          compressedSize: size,
          uncompressedSize: size,
          mtimeMs: mtimeSec > 0 ? mtimeSec * 1000 : null,
          method: 'TAR',
          dataOffset,
        });
      }
    }
    pos = dataOffset + padded;
  }
  return out;
}

const isGzip = (b: Uint8Array) => b.length >= 10 && b[0] === 0x1f && b[1] === 0x8b;

export function listArchive(bytes: Uint8Array, _inflateRaw: InflateFn, gunzip: InflateFn, fileName = 'file'): ArchiveListing | null {
  const zip = readZipRecords(bytes);
  if (zip) {
    return {
      format: 'zip',
      totalEntries: zip.length,
      totalUncompressedBytes: zip.reduce((acc, e) => acc + e.uncompressedSize, 0),
      entries: zip.map(({ localHeaderOffset: _l, methodCode: _m, ...info }) => info),
    };
  }
  if (isGzip(bytes)) {
    const unpacked = gunzip(bytes);
    if (!unpacked) return null;
    const tar = readTarRecords(unpacked);
    if (tar) {
      return {
        format: 'tar',
        totalEntries: tar.length,
        totalUncompressedBytes: tar.reduce((acc, e) => acc + e.uncompressedSize, 0),
        entries: tar.map(({ dataOffset: _d, ...info }) => ({ ...info, method: 'TAR+GZIP' })),
      };
    }
    const innerName = fileName.replace(/\.(?:gz|gzip)$/i, '') || 'decompressed';
    return {
      format: 'gzip',
      totalEntries: 1,
      totalUncompressedBytes: unpacked.length,
      entries: [{ path: innerName, isDir: false, compressedSize: bytes.length, uncompressedSize: unpacked.length, mtimeMs: null, method: 'GZIP' }],
    };
  }
  const tar = readTarRecords(bytes);
  if (tar) {
    return {
      format: 'tar',
      totalEntries: tar.length,
      totalUncompressedBytes: tar.reduce((acc, e) => acc + e.uncompressedSize, 0),
      entries: tar.map(({ dataOffset: _d, ...info }) => info),
    };
  }
  return null;
}

export function extractArchiveEntry(
  bytes: Uint8Array,
  entryPath: string,
  maxBytes: number,
  inflateRaw: InflateFn,
  gunzip: InflateFn,
): Uint8Array | null {
  const target = entryPath.replace(/^\/+/, '');
  const zip = readZipRecords(bytes);
  if (zip) {
    const rec = zip.find((r) => r.path === target);
    return rec ? readZipEntryData(bytes, rec, maxBytes, inflateRaw) : null;
  }
  if (isGzip(bytes)) {
    const unpacked = gunzip(bytes);
    if (!unpacked) return null;
    const tar = readTarRecords(unpacked);
    if (tar) {
      const rec = tar.find((r) => r.path === target);
      if (!rec || rec.isDir || rec.uncompressedSize > maxBytes || rec.dataOffset + rec.uncompressedSize > unpacked.length) return null;
      return unpacked.subarray(rec.dataOffset, rec.dataOffset + rec.uncompressedSize).slice();
    }
    return unpacked.length <= maxBytes ? unpacked : null;
  }
  const tar = readTarRecords(bytes);
  if (tar) {
    const rec = tar.find((r) => r.path === target);
    if (!rec || rec.isDir || rec.uncompressedSize > maxBytes || rec.dataOffset + rec.uncompressedSize > bytes.length) return null;
    return bytes.subarray(rec.dataOffset, rec.dataOffset + rec.uncompressedSize).slice();
  }
  return null;
}
