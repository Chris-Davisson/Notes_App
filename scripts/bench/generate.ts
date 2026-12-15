import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { BENCH_SPEC } from './spec';

/** Deterministic PRNG (mulberry32): the same seed always builds the same tree. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
    chance: (p: number) => next() < p,
  };
}
type Rng = ReturnType<typeof rng>;

const WORDS = 'the a system note link canvas agent file design plan graph index buffer render write history token pane board review build test metric budget folder search context model page signal cache layer queue event watch merge track draft scope'.split(' ');
const NON_ASCII = ['日本語のメモ', '中文笔记', '한국어 노트', 'café — naïve', '✅ done 🚀', 'Ελληνικά', 'Ünïcödé — test'];

function sentence(r: Rng, words: number): string {
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(r.pick(WORDS));
  const s = out.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}

function relLink(from: string, to: string): string {
  const rel = posix.relative(posix.dirname(from), to);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

export function noteBody(r: Rng, path: string, targetBytes: number, links: string[], nonAscii: boolean): string {
  const parts: string[] = [];
  let length = 0;
  const push = (...lines: string[]) => {
    for (const line of lines) {
      parts.push(line);
      length += line.length + 1;
    }
  };
  push(`# ${sentence(r, 4).slice(0, -1)}`, '');
  let linkIndex = 0;
  while (length < targetBytes) {
    const kind = r.int(0, 10);
    if (kind < 6) {
      let p = sentence(r, r.int(8, 30));
      if (linkIndex < links.length && r.chance(0.5)) {
        const target = links[linkIndex++] as string;
        p += ` See [${posix.basename(target, '.md')}](${relLink(path, target)}).`;
      }
      if (nonAscii && r.chance(0.3)) p += ` ${r.pick(NON_ASCII)}`;
      push(p, '');
    } else if (kind < 8) {
      for (let i = 0; i < r.int(2, 6); i++) push(`- ${r.chance(0.2) ? '[ ] ' : ''}${sentence(r, r.int(3, 9))}`);
      push('');
    } else if (kind < 9) {
      push(`## ${sentence(r, 3).slice(0, -1)}`, '');
    } else {
      push('| key | value |', '| --- | --- |');
      for (let i = 0; i < r.int(2, 5); i++) push(`| ${r.pick(WORDS)} | ${r.int(0, 1000)} |`);
      push('');
    }
  }
  while (linkIndex < links.length) {
    const target = links[linkIndex++] as string;
    parts.push(`- [${posix.basename(target, '.md')}](${relLink(path, target)})`);
  }
  return parts.join('\n') + '\n';
}

function png(r: Rng, targetBytes: number): Buffer {
  const side = Math.max(8, Math.floor(Math.sqrt(targetBytes / 3)));
  const raw = Buffer.alloc(side * (side * 3 + 1));
  for (let i = 0; i < raw.length; i++) raw[i] = (r.next() * 256) | 0;
  for (let y = 0; y < side; y++) raw[y * (side * 3 + 1)] = 0;
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 0 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function pdf(r: Rng, targetBytes: number): Buffer {
  const text = `BT /F1 18 Tf 72 720 Td (${sentence(r, 6)}) Tj ET`;
  const pad = 'x'.repeat(Math.max(0, targetBytes - 600));
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  body += `% ${pad}\n`;
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/** An MP4 container header with an opaque payload: right size and type, not decodable. */
function mp4(r: Rng, targetBytes: number): Buffer {
  const ftyp = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
  const payload = Buffer.alloc(targetBytes - ftyp.length - 8);
  for (let i = 0; i < payload.length; i += 4096) payload[i] = (r.next() * 256) | 0;
  const head = Buffer.alloc(8);
  head.writeUInt32BE(payload.length + 8);
  head.write('mdat', 4, 'ascii');
  return Buffer.concat([ftyp, head, payload]);
}

function svg(r: Rng): string {
  const shapes = Array.from({ length: r.int(5, 30) }, () =>
    `<circle cx="${r.int(0, 400)}" cy="${r.int(0, 300)}" r="${r.int(4, 60)}" fill="hsl(${r.int(0, 360)} 70% 50%)"/>`,
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">${shapes}</svg>\n`;
}

function htmlPage(index: number, animated: boolean) {
  const title = `Bench page ${index}`;
  return {
    'index.html': `<!doctype html>\n<html><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="./style.css"></head>\n<body><h1>${title}</h1><canvas id="c" width="320" height="200"></canvas><script type="module" src="./app.js"></script></body></html>\n`,
    'style.css': `body { font-family: sans-serif; margin: 16px; }\ncanvas { border: 1px solid #888; }\n`,
    'app.js': animated
      ? `const ctx = document.getElementById('c').getContext('2d');\nlet t = 0;\nfunction frame() { t += 1; ctx.clearRect(0, 0, 320, 200); ctx.fillRect(160 + Math.sin(t / 20) * 120, 90, 20, 20); requestAnimationFrame(frame); }\nframe();\n`
      : `const ctx = document.getElementById('c').getContext('2d');\nctx.fillRect(150, 90, 20, 20);\n`,
  };
}

export interface GenerateResult {
  files: number;
  notes: number;
  mediaBytes: number;
}

export function generateBench(root: string, spec = BENCH_SPEC): GenerateResult {
  const r = rng(spec.seed);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  let files = 0;
  const write = (rel: string, data: string | Buffer) => {
    const abs = join(root, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, data);
    files++;
  };

  // Folders: a random tree, each folder at most maxDepth deep.
  const folders: string[] = ['notes'];
  while (folders.length < spec.notes.folders) {
    const parent = r.pick(folders);
    if (parent.split('/').length >= spec.notes.maxDepth) continue;
    folders.push(`${parent}/${r.pick(WORDS)}-${folders.length}`);
  }

  const notePaths = Array.from({ length: spec.notes.count }, (_, i) => `${r.pick(folders)}/note-${String(i).padStart(5, '0')}.md`);
  const bandFor = (x: number) => {
    let acc = 0;
    for (const band of spec.notes.sizeBands) {
      acc += band.share;
      if (x < acc) return band;
    }
    return spec.notes.sizeBands[0];
  };

  notePaths.forEach((path) => {
    const band = bandFor(r.next());
    const target = r.int(band.min, band.max);
    const links = Array.from({ length: r.int(0, spec.notes.avgLinks * 2 + 1) }, () => r.pick(notePaths)).filter((t) => t !== path);
    let text = noteBody(r, path, target, links, r.chance(spec.notes.nonAsciiShare));
    if (r.chance(spec.notes.frontmatterShare)) text = `---\ntitle: ${posix.basename(path, '.md')}\ntags: [${r.pick(WORDS)}, ${r.pick(WORDS)}]\n---\n\n${text}`;
    if (r.chance(spec.notes.crlfShare)) text = text.replace(/\n/g, '\r\n');
    const bytes = Buffer.from(text, 'utf8');
    write(path, r.chance(spec.notes.bomShare) ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]) : bytes);
  });

  // HTML pages, each in its own folder.
  const pagePaths: string[] = [];
  for (let i = 0; i < spec.html.pages; i++) {
    const dir = `pages/page-${String(i + 1).padStart(2, '0')}`;
    for (const [name, content] of Object.entries(htmlPage(i + 1, i < spec.html.animated))) write(`${dir}/${name}`, content);
    pagePaths.push(`${dir}/index.html`);
  }

  // Media, sized so the total lands on media.totalBytes.
  const mediaPaths: string[] = [];
  let mediaBytes = 0;
  const writeMedia = (rel: string, data: string | Buffer) => {
    write(rel, data);
    mediaPaths.push(rel);
    mediaBytes += Buffer.byteLength(data);
  };
  for (let i = 0; i < spec.media.svgs; i++) writeMedia(`media/svg/shape-${i}.svg`, svg(r));
  for (let i = 0; i < spec.media.pdfs; i++) writeMedia(`media/pdf/doc-${i}.pdf`, pdf(r, spec.media.pdfBytes));
  writeMedia('media/video/clip.mp4', mp4(r, spec.media.mp4Bytes));
  const perPng = Math.floor((spec.media.totalBytes - mediaBytes) / spec.media.pngs);
  for (let i = 0; i < spec.media.pngs; i++) writeMedia(`media/png/image-${i}.png`, png(r, perPng));

  // The board, written directly as JSON Canvas 1.0.
  const b = spec.board;
  const nodes: Record<string, unknown>[] = [];
  const cols = 40;
  const place = (i: number) => ({ x: (i % cols) * 320, y: Math.floor(i / cols) * 240, width: 280, height: 200 });
  let n = 0;
  for (let i = 0; i < b.groups; i++) {
    nodes.push({ id: `g${i}`, type: 'group', label: sentence(r, 2).slice(0, -1), x: i * 1600, y: -800, width: 1500, height: 700 });
  }
  for (let i = 0; i < b.textNodes; i++) nodes.push({ id: `t${i}`, type: 'text', text: sentence(r, r.int(5, 25)), ...place(n++) });
  for (let i = 0; i < b.fileNodes; i++) {
    const file = i % 3 === 0 ? r.pick(mediaPaths) : r.pick(notePaths);
    nodes.push({ id: `f${i}`, type: 'file', file, ...place(n++) });
  }
  // Code cards: the pages' scripts and styles, which enter as Monaco (`enterCardMonaco`).
  for (let i = 0; i < b.codeNodes; i++) {
    const page = pagePaths[i % pagePaths.length]!;
    nodes.push({ id: `c${i}`, type: 'file', file: page.replace(/index\.html$/, i % 2 === 0 ? 'app.js' : 'style.css'), ...place(n++) });
  }
  for (let i = 0; i < b.htmlNodes; i++) nodes.push({ id: `h${i}`, type: 'file', file: pagePaths[i % pagePaths.length], ...place(n++) });
  const linkable = nodes.filter((node) => node.type !== 'group').map((node) => node.id as string);
  const edges = Array.from({ length: b.edges }, (_, i) => {
    const edge: Record<string, unknown> = { id: `e${i}`, fromNode: r.pick(linkable), toNode: r.pick(linkable) };
    if (i < b.labeledEdges) edge.label = r.pick(WORDS);
    return edge;
  });
  write('bench.canvas', JSON.stringify({ nodes, edges }, null, 2) + '\n');

  return { files, notes: notePaths.length, mediaBytes };
}
