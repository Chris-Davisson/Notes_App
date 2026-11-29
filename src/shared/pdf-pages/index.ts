/**
 * The page sizes of a PDF, read straight from its page dictionaries, for a
 * board's Fit-to-PDF (whiteboard-view). Not a PDF parser: it finds every
 * `/Type /Page` and `/Type /Pages` dictionary, in the file and in its
 * Flate-compressed object streams, and reads their boxes, rotation and count.
 * Good enough to size a card; null when it finds no page.
 */
export interface PdfPageSize {
  /** In PDF points (1/72 in), rotation applied. */
  width: number;
  height: number;
}

/** No dictionary search walks further than this from its `/Type`. */
const DICT_SCAN_LIMIT = 1 << 16;
/** More pages than this are not believed. */
const MAX_PAGES = 100_000;

const TYPE = /\/Type\s*\/(Pages?)(?![A-Za-z0-9#])/g;
const OBJ_STM = /\/Type\s*\/ObjStm(?![A-Za-z0-9#])/g;
const BOX = (key: string) => new RegExp(`/${key}\\s*\\[\\s*(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s*\\]`);
const CROP_BOX = BOX('CropBox');
const MEDIA_BOX = BOX('MediaBox');
const ROTATE = /\/Rotate\s+(-?\d+)/;
const COUNT = /\/Count\s+(\d+)/;
const DIRECT_LENGTH = /\/Length\s+(\d+)(?!\s+\d+\s+R)/;

/** One character per byte, so string offsets are byte offsets. */
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

export function pdfPageSizes(bytes: Uint8Array, inflate: (data: Uint8Array) => Uint8Array | null): PdfPageSize[] | null {
  const text = latin1(bytes);
  const sources = [text, ...objectStreams(text, bytes, inflate)];

  type Box = { width: number; height: number };
  const pages: (Box | null)[] = [];
  let inherited: Box | null = null;
  let count = 0;
  for (const src of sources) {
    for (const m of src.matchAll(TYPE)) {
      const dict = dictAround(src, m.index);
      if (!dict) continue;
      const box = boxOf(dict);
      if (m[1] === 'Pages') {
        count = Math.max(count, Number(COUNT.exec(dict)?.[1] ?? 0));
        inherited ??= box;
      } else {
        pages.push(box);
      }
    }
  }
  const total = Math.min(count || pages.length, MAX_PAGES);
  const known = pages.filter((p): p is Box => p !== null);
  const fallback = inherited ?? mostCommon(known);
  if (total === 0 || !fallback) return null;
  return Array.from({ length: total }, (_, i) => pages[i] ?? fallback);
}

/** The text of every object stream (`/Type /ObjStm`), inflated when it is Flate-encoded. */
function objectStreams(text: string, bytes: Uint8Array, inflate: (data: Uint8Array) => Uint8Array | null): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(OBJ_STM)) {
    const keyword = text.indexOf('stream', m.index);
    if (keyword < 0) continue;
    const dict = text.slice(Math.max(0, text.lastIndexOf('obj', m.index)), keyword);
    let start = keyword + 'stream'.length;
    if (text[start] === '\r') start++;
    if (text[start] === '\n') start++;
    const length = Number(DIRECT_LENGTH.exec(dict)?.[1] ?? NaN);
    let end = Number.isFinite(length) ? start + length : text.indexOf('endstream', start);
    if (end < start) continue;
    if (!Number.isFinite(length)) while (end > start && (text[end - 1] === '\n' || text[end - 1] === '\r')) end--;
    const data = bytes.subarray(start, end);
    if (!/\/Filter\s*\[?\s*\/FlateDecode/.test(dict)) {
      if (!/\/Filter/.test(dict)) out.push(latin1(data));
      continue;
    }
    const inflated = inflate(data);
    if (inflated) out.push(latin1(inflated));
  }
  return out;
}

/** The `<< … >>` dictionary holding offset `at`, nested dictionaries included. */
function dictAround(src: string, at: number): string | null {
  let start = -1;
  for (let i = at - 1, depth = 0; i > 0 && at - i < DICT_SCAN_LIMIT; i--) {
    if (src[i] === '>' && src[i - 1] === '>') {
      depth++;
      i--;
    } else if (src[i] === '<' && src[i - 1] === '<') {
      if (depth === 0) {
        start = i - 1;
        break;
      }
      depth--;
      i--;
    }
  }
  if (start < 0) return null;
  for (let i = at, depth = 0; i < src.length - 1 && i - at < DICT_SCAN_LIMIT; i++) {
    if (src[i] === '<' && src[i + 1] === '<') {
      depth++;
      i++;
    } else if (src[i] === '>' && src[i + 1] === '>') {
      if (depth === 0) return src.slice(start, i + 2);
      depth--;
      i++;
    }
  }
  return null;
}

/** The box a viewer shows (CropBox, else MediaBox), turned by /Rotate. */
function boxOf(dict: string): PdfPageSize | null {
  const m = CROP_BOX.exec(dict) ?? MEDIA_BOX.exec(dict);
  if (!m) return null;
  const [x1, y1, x2, y2] = m.slice(1, 5).map(Number) as [number, number, number, number];
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  if (!(width > 0 && height > 0)) return null;
  const turned = Math.abs(Number(ROTATE.exec(dict)?.[1] ?? 0)) % 180 === 90;
  return turned ? { width: height, height: width } : { width, height };
}

function mostCommon(boxes: readonly PdfPageSize[]): PdfPageSize | null {
  const tally = new Map<string, { box: PdfPageSize; n: number }>();
  for (const b of boxes) {
    const k = `${b.width}x${b.height}`;
    const t = tally.get(k);
    if (t) t.n++;
    else tally.set(k, { box: b, n: 1 });
  }
  let best: { box: PdfPageSize; n: number } | null = null;
  for (const t of tally.values()) if (!best || t.n > best.n) best = t;
  return best?.box ?? null;
}
