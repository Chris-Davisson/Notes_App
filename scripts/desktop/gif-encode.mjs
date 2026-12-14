/**
 * Zero-dependency GIF89a encoder for crisp UI demo recordings.
 *
 * Accepts Electron `NativeImage.toBitmap()` BGRA buffers (or RGBA with `format: 'rgba'`),
 * crops each frame to its changed bounding box, builds a per-frame median-cut local palette
 * (preserving exact flat UI colors), and compresses with variable-width GIF LZW.
 */

const CLEAR_CODE = 256;
const EOI_CODE = 257;
const FIRST_CODE = 258;
const MAX_CODE = 4096;
const HASH_SIZE = 8192;
const HASH_MASK = HASH_SIZE - 1;

function writeUint16LE(out, value) {
  out.push(value & 0xff, (value >> 8) & 0xff);
}

/**
 * Median-cut quantization over exact 24-bit RGB frequency entries.
 * Returns an array of `[r, g, b]` tuples (at most `maxColors`).
 */
function buildPalette(colorCounts, maxColors) {
  const entries = [];
  for (const [rgb, count] of colorCounts) {
    entries.push({ r: (rgb >> 16) & 0xff, g: (rgb >> 8) & 0xff, b: rgb & 0xff, count });
  }
  if (entries.length === 0) return [[0, 0, 0]];
  if (entries.length <= maxColors) return entries.map((e) => [e.r, e.g, e.b]);

  const makeBox = (items) => {
    let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0, total = 0;
    for (let i = 0; i < items.length; i++) {
      const e = items[i];
      if (e.r < rMin) rMin = e.r;
      if (e.r > rMax) rMax = e.r;
      if (e.g < gMin) gMin = e.g;
      if (e.g > gMax) gMax = e.g;
      if (e.b < bMin) bMin = e.b;
      if (e.b > bMax) bMax = e.b;
      total += e.count;
    }
    const rRange = rMax - rMin;
    const gRange = gMax - gMin;
    const bRange = bMax - bMin;
    const maxRange = Math.max(rRange, gRange, bRange);
    const channel = rRange >= gRange && rRange >= bRange ? 'r' : gRange >= bRange ? 'g' : 'b';
    // Weight range by sublinear pixel population so both subtle UI backgrounds and small accent colors stay sharp.
    const score = items.length > 1 ? maxRange * Math.pow(total, 0.35) : 0;
    return { items, total, channel, score };
  };

  const boxes = [makeBox(entries)];
  while (boxes.length < maxColors) {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].score > bestScore) {
        bestScore = boxes[i].score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;

    const box = boxes[bestIdx];
    const ch = box.channel;
    box.items.sort((a, b) => a[ch] - b[ch]);
    const half = box.total / 2;
    let acc = 0;
    let split = 1;
    for (let i = 0; i < box.items.length - 1; i++) {
      acc += box.items[i].count;
      if (acc >= half) {
        split = i + 1;
        break;
      }
    }
    boxes.splice(bestIdx, 1, makeBox(box.items.slice(0, split)), makeBox(box.items.slice(split)));
  }

  return boxes.map(({ items, total }) => {
    let rSum = 0, gSum = 0, bSum = 0;
    for (let i = 0; i < items.length; i++) {
      const e = items[i];
      rSum += e.r * e.count;
      gSum += e.g * e.count;
      bSum += e.b * e.count;
    }
    return [Math.round(rSum / total), Math.round(gSum / total), Math.round(bSum / total)];
  });
}

function lzwEncode(indices) {
  const out = [8]; // minimum LZW code size = 8 bits
  const block = new Uint8Array(255);
  let blockLen = 0;
  let bitBuf = 0;
  let bitCount = 0;

  const flushBlock = () => {
    if (blockLen === 0) return;
    out.push(blockLen);
    for (let i = 0; i < blockLen; i++) out.push(block[i]);
    blockLen = 0;
  };

  const emitCode = (code, size) => {
    bitBuf |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      block[blockLen++] = bitBuf & 0xff;
      if (blockLen === 255) flushBlock();
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };

  const keys = new Int32Array(HASH_SIZE).fill(-1);
  const vals = new Int32Array(HASH_SIZE);
  let nextCode = FIRST_CODE;
  let codeSize = 9;

  const resetTable = () => {
    keys.fill(-1);
    nextCode = FIRST_CODE;
    codeSize = 9;
  };

  emitCode(CLEAR_CODE, codeSize);
  let prefix = indices[0];

  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    let slot = ((key * 2654435761) >>> 19) & HASH_MASK;
    let found = -1;
    while (keys[slot] !== -1) {
      if (keys[slot] === key) {
        found = vals[slot];
        break;
      }
      slot = (slot + 1) & HASH_MASK;
    }
    if (found !== -1) {
      prefix = found;
    } else {
      emitCode(prefix, codeSize);
      if (nextCode < MAX_CODE) {
        keys[slot] = key;
        vals[slot] = nextCode++;
        if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emitCode(CLEAR_CODE, codeSize);
        resetTable();
      }
      prefix = k;
    }
  }

  emitCode(prefix, codeSize);
  if (nextCode === (1 << codeSize) && codeSize < 12) codeSize++;
  emitCode(EOI_CODE, codeSize);

  if (bitCount > 0) {
    block[blockLen++] = bitBuf & 0xff;
  }
  flushBlock();
  out.push(0); // block terminator
  return out;
}

/**
 * Encode an array of frames `{ pixels: Uint8Array, delayMs: number }` into a GIF89a `Buffer`.
 * @param {{ width: number, height: number, frames: Array<{ pixels: Uint8Array, delayMs: number }>, format?: 'bgra' | 'rgba' }} options
 */
export function encodeGif({ width, height, frames, format = 'bgra' }) {
  if (frames.length === 0) throw new Error('encodeGif requires at least one frame');
  const rOff = format === 'bgra' ? 2 : 0;
  const gOff = 1;
  const bOff = format === 'bgra' ? 0 : 2;

  // Coalesce consecutive identical frames into longer delays.
  const merged = [];
  for (const frame of frames) {
    const prev = merged[merged.length - 1];
    if (prev && Buffer.compare(prev.pixels, frame.pixels) === 0) {
      prev.delayMs += frame.delayMs;
    } else {
      merged.push({ pixels: frame.pixels, delayMs: frame.delayMs });
    }
  }

  const chunks = [];
  const header = [
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
    width & 0xff, (width >> 8) & 0xff,
    height & 0xff, (height >> 8) & 0xff,
    0x70, 0x00, 0x00, // no global color table, 8-bit color resolution
    // NETSCAPE2.0 infinite loop application extension
    0x21, 0xff, 0x0b,
    0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
    0x03, 0x01, 0x00, 0x00, 0x00,
  ];
  chunks.push(Buffer.from(header));

  let prevPixels = null;

  for (let f = 0; f < merged.length; f++) {
    const { pixels, delayMs } = merged[f];
    let minX = 0, minY = 0, maxX = width - 1, maxY = height - 1;
    let unchangedCount = 0;

    if (prevPixels) {
      minX = width; minY = height; maxX = -1; maxY = -1;
      for (let y = 0; y < height; y++) {
        const rowOff = y * width * 4;
        for (let x = 0; x < width; x++) {
          const i = rowOff + x * 4;
          if (
            pixels[i + rOff] !== prevPixels[i + rOff] ||
            pixels[i + gOff] !== prevPixels[i + gOff] ||
            pixels[i + bOff] !== prevPixels[i + bOff]
          ) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX) {
        minX = 0; minY = 0; maxX = 0; maxY = 0;
      }
    }

    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    const colorCounts = new Map();

    for (let y = minY; y <= maxY; y++) {
      const rowOff = y * width * 4;
      for (let x = minX; x <= maxX; x++) {
        const i = rowOff + x * 4;
        const r = pixels[i + rOff];
        const g = pixels[i + gOff];
        const b = pixels[i + bOff];
        if (
          prevPixels &&
          r === prevPixels[i + rOff] &&
          g === prevPixels[i + gOff] &&
          b === prevPixels[i + bOff]
        ) {
          unchangedCount++;
          continue;
        }
        const rgb = (r << 16) | (g << 8) | b;
        colorCounts.set(rgb, (colorCounts.get(rgb) ?? 0) + 1);
      }
    }

    const useTrans = prevPixels !== null && unchangedCount > 0;
    const transIndex = 255;
    const palette = buildPalette(colorCounts, useTrans ? 255 : 256);
    const cache = new Map();
    if (colorCounts.size <= palette.length) {
      let idx = 0;
      for (const rgb of colorCounts.keys()) cache.set(rgb, idx++);
    }

    const nearest = (rgb) => {
      const hit = cache.get(rgb);
      if (hit !== undefined) return hit;
      const r = (rgb >> 16) & 0xff;
      const g = (rgb >> 8) & 0xff;
      const b = rgb & 0xff;
      let best = 0;
      let bestDist = Infinity;
      for (let i = 0; i < palette.length; i++) {
        const p = palette[i];
        const dr = r - p[0];
        const dg = g - p[1];
        const db = b - p[2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) {
          bestDist = d;
          best = i;
          if (d === 0) break;
        }
      }
      cache.set(rgb, best);
      return best;
    };

    const indices = new Uint8Array(cropW * cropH);
    let outIdx = 0;
    for (let y = minY; y <= maxY; y++) {
      const rowOff = y * width * 4;
      for (let x = minX; x <= maxX; x++) {
        const i = rowOff + x * 4;
        const r = pixels[i + rOff];
        const g = pixels[i + gOff];
        const b = pixels[i + bOff];
        if (
          useTrans &&
          r === prevPixels[i + rOff] &&
          g === prevPixels[i + gOff] &&
          b === prevPixels[i + bOff]
        ) {
          indices[outIdx++] = transIndex;
        } else {
          indices[outIdx++] = nearest((r << 16) | (g << 8) | b);
        }
      }
    }

    const frameMeta = [];
    // Graphics Control Extension: disposal=1 (do not dispose), optional transparent index
    frameMeta.push(0x21, 0xf9, 0x04, 0x04 | (useTrans ? 1 : 0));
    writeUint16LE(frameMeta, Math.max(2, Math.round(delayMs / 10)));
    frameMeta.push(useTrans ? transIndex : 0x00, 0x00);

    // Image Descriptor + 256-color Local Color Table
    frameMeta.push(0x2c);
    writeUint16LE(frameMeta, minX);
    writeUint16LE(frameMeta, minY);
    writeUint16LE(frameMeta, cropW);
    writeUint16LE(frameMeta, cropH);
    frameMeta.push(0x87); // local color table flag (1) + 256 entries (size = 7)

    for (let i = 0; i < 256; i++) {
      const p = palette[i];
      if (p) frameMeta.push(p[0], p[1], p[2]);
      else frameMeta.push(0, 0, 0);
    }

    chunks.push(Buffer.from(frameMeta));
    chunks.push(Buffer.from(lzwEncode(indices)));
    prevPixels = pixels;
  }

  chunks.push(Buffer.from([0x3b])); // GIF trailer
  return Buffer.concat(chunks);
}
