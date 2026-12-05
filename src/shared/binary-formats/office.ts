/**
 * Office Open XML (.docx, .xlsx, .pptx), OpenDocument (.odt), and EPUB (.epub)
 * readers built over ZIP entry readers. Pure and zero-dependency.
 */

export type ReadContainerEntry = (entryPath: string) => string | null;
export type ListContainerPaths = () => string[];

export type DocBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; rows: string[][] };

export interface ParsedDocument {
  type: 'document';
  title: string;
  blocks: DocBlock[];
  markdown: string;
}

export interface ParsedWorkbook {
  type: 'workbook';
  sheets: { name: string; rows: string[][] }[];
}

export interface ParsedPresentation {
  type: 'presentation';
  slides: { number: number; title: string; bullets: string[]; notes: string }[];
}

export interface ParsedEbook {
  type: 'ebook';
  title: string;
  creator: string;
  chapters: { id: string; title: string; paragraphs: string[] }[];
}

export type OfficeContent = ParsedDocument | ParsedWorkbook | ParsedPresentation | ParsedEbook;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function stripXmlTags(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
}

function blocksToMarkdown(blocks: DocBlock[]): string {
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.kind === 'heading') parts.push(`${'#'.repeat(Math.min(Math.max(b.level, 1), 6))} ${b.text}`);
    else if (b.kind === 'paragraph') parts.push(b.text);
    else if (b.kind === 'list') parts.push(b.items.map((it) => `- ${it}`).join('\n'));
    else if (b.kind === 'table' && b.rows.length > 0) {
      const cols = b.rows.reduce((n, r) => Math.max(n, r.length), 1);
      const pad = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ')).join(' | ')} |`;
      const sep = `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`;
      parts.push([pad(b.rows[0]!), sep, ...b.rows.slice(1).map(pad)].join('\n'));
    }
  }
  return `${parts.join('\n\n')}\n`;
}

function parseDocxParagraph(pXml: string): { level: number | null; list: boolean; text: string } | null {
  const styleMatch = /<w:pStyle[^>]*w:val="([^"]+)"/i.exec(pXml);
  const style = styleMatch?.[1] ?? '';
  const headingMatch = /^Heading(\d)$/i.exec(style) ?? /^heading\s*(\d)$/i.exec(style);
  const isTitle = /^Title$/i.test(style);
  const level = isTitle ? 1 : headingMatch ? Number(headingMatch[1]) : null;
  const list = /<w:numPr\b/i.test(pXml) || /^List/i.test(style);

  const runs: string[] = [];
  for (const rm of pXml.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>|<w:hyperlink\b[^>]*>([\s\S]*?)<\/w:hyperlink>/g)) {
    const inner = rm[1] ?? rm[2] ?? '';
    let txt = '';
    for (const tm of inner.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g)) {
      if (tm[0].startsWith('<w:tab')) txt += '\t';
      else if (tm[0].startsWith('<w:br')) txt += '\n';
      else txt += decodeXmlEntities(tm[1] ?? '');
    }
    if (!txt) continue;
    const bold = /<w:b(?:\s*\/>|\s+w:val="(?:true|1)")/i.test(inner);
    const italic = /<w:i(?:\s*\/>|\s+w:val="(?:true|1)")/i.test(inner);
    if (bold && italic && level === null) txt = `***${txt}***`;
    else if (bold && level === null) txt = `**${txt}**`;
    else if (italic && level === null) txt = `*${txt}*`;
    runs.push(txt);
  }
  const text = runs.join('').trim();
  return text ? { level, list, text } : null;
}

export function parseDocx(read: ReadContainerEntry, fallbackTitle = 'Document'): ParsedDocument | null {
  const xml = read('word/document.xml');
  if (!xml) return null;
  const core = read('docProps/core.xml') ?? '';
  const coreTitle = /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i.exec(core)?.[1]?.trim();
  const blocks: DocBlock[] = [];
  let pendingList: string[] = [];
  const flushList = () => {
    if (pendingList.length) {
      blocks.push({ kind: 'list', items: pendingList });
      pendingList = [];
    }
  };

  // Walk top-level <w:tbl> and <w:p> in document order.
  for (const m of xml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)) {
    const chunk = m[0];
    if (chunk.startsWith('<w:tbl')) {
      flushList();
      const rows: string[][] = [];
      for (const tr of chunk.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)) {
        const cells: string[] = [];
        for (const tc of tr[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)) {
          const parts: string[] = [];
          for (const wt of tc[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)) parts.push(decodeXmlEntities(wt[1] ?? ''));
          cells.push(parts.join('').trim());
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length) blocks.push({ kind: 'table', rows });
    } else {
      const p = parseDocxParagraph(chunk);
      if (!p) continue;
      if (p.list) {
        pendingList.push(p.text);
      } else {
        flushList();
        if (p.level !== null) blocks.push({ kind: 'heading', level: p.level, text: p.text });
        else blocks.push({ kind: 'paragraph', text: p.text });
      }
    }
  }
  flushList();
  const title = (coreTitle && decodeXmlEntities(coreTitle)) || (blocks[0]?.kind === 'heading' ? blocks[0].text : fallbackTitle);
  return { type: 'document', title, blocks, markdown: blocksToMarkdown(blocks) };
}

export function parseOdt(read: ReadContainerEntry, fallbackTitle = 'Document'): ParsedDocument | null {
  const xml = read('content.xml');
  if (!xml) return null;
  const blocks: DocBlock[] = [];
  for (const m of xml.matchAll(/<text:(h|p)\b([^>]*)>([\s\S]*?)<\/text:\1>/g)) {
    const isH = m[1] === 'h';
    const attrs = m[2] ?? '';
    const text = stripXmlTags(m[3] ?? '').trim();
    if (!text) continue;
    if (isH) {
      const lvl = Number(/text:outline-level="(\d+)"/.exec(attrs)?.[1] ?? '1');
      blocks.push({ kind: 'heading', level: lvl, text });
    } else {
      blocks.push({ kind: 'paragraph', text });
    }
  }
  return { type: 'document', title: fallbackTitle, blocks, markdown: blocksToMarkdown(blocks) };
}

function colIndexFromRef(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase() ?? '';
  if (!letters) return -1;
  let col = 0;
  for (let i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64);
  return col - 1;
}

export function parseXlsx(read: ReadContainerEntry, listPaths: ListContainerPaths): ParsedWorkbook | null {
  const wbXml = read('xl/workbook.xml');
  if (!wbXml) return null;

  const sharedStrings: string[] = [];
  const sstXml = read('xl/sharedStrings.xml');
  if (sstXml) {
    for (const si of sstXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const parts: string[] = [];
      for (const t of si[1]!.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) parts.push(decodeXmlEntities(t[1] ?? ''));
      sharedStrings.push(parts.join(''));
    }
  }

  // Map r:id -> target path in xl/_rels/workbook.xml.rels
  const relMap = new Map<string, string>();
  const relsXml = read('xl/_rels/workbook.xml.rels') ?? '';
  for (const rel of relsXml.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)) {
    const target = rel[2]!.replace(/^\/+/, '');
    relMap.set(rel[1]!, target.startsWith('xl/') ? target : `xl/${target}`);
  }
  for (const rel of relsXml.matchAll(/<Relationship\b[^>]*\bTarget="([^"]+)"[^>]*\bId="([^"]+)"/g)) {
    const target = rel[1]!.replace(/^\/+/, '');
    if (!relMap.has(rel[2]!)) relMap.set(rel[2]!, target.startsWith('xl/') ? target : `xl/${target}`);
  }

  const sheetSpecs: { name: string; path: string }[] = [];
  let idx = 1;
  for (const sh of wbXml.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attrs = sh[1] ?? '';
    const name = decodeXmlEntities(/\bname="([^"]+)"/.exec(attrs)?.[1] ?? `Sheet ${idx}`);
    const rId = /\br:id="([^"]+)"/.exec(attrs)?.[1] ?? '';
    const path = relMap.get(rId) ?? `xl/worksheets/sheet${idx}.xml`;
    sheetSpecs.push({ name, path });
    idx++;
  }
  if (sheetSpecs.length === 0) {
    for (const p of listPaths().filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(x)).sort()) {
      sheetSpecs.push({ name: p.slice(p.lastIndexOf('/') + 1).replace(/\.xml$/i, ''), path: p });
    }
  }

  const sheets = sheetSpecs.map(({ name, path }) => {
    const sXml = read(path) ?? '';
    const rows: string[][] = [];
    for (const rm of sXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      let nextCol = 0;
      for (const cm of rm[1]!.matchAll(/<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cm[1] ?? '';
        const body = cm[2] ?? '';
        const ref = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1] ?? '';
        const col = ref ? colIndexFromRef(ref) : nextCol;
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? '';
        let val: string;
        if (type === 'inlineStr') {
          val = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => decodeXmlEntities(x[1] ?? '')).join('');
        } else {
          const rawV = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '';
          if (type === 's') val = sharedStrings[Number(rawV)] ?? rawV;
          else if (type === 'b') val = rawV === '1' ? 'TRUE' : 'FALSE';
          else val = decodeXmlEntities(rawV);
        }
        const targetCol = Math.max(0, col);
        while (row.length < targetCol) row.push('');
        row[targetCol] = val;
        nextCol = targetCol + 1;
      }
      rows.push(row);
    }
    return { name, rows };
  });

  return { type: 'workbook', sheets };
}

export function parsePptx(read: ReadContainerEntry, listPaths: ListContainerPaths): ParsedPresentation | null {
  const slidePaths = listPaths()
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = Number(/slide(\d+)\.xml$/i.exec(a)?.[1] ?? 0);
      const nb = Number(/slide(\d+)\.xml$/i.exec(b)?.[1] ?? 0);
      return na - nb;
    });
  if (slidePaths.length === 0) return null;

  const slides = slidePaths.map((sp, idx) => {
    const xml = read(sp) ?? '';
    const num = Number(/slide(\d+)\.xml$/i.exec(sp)?.[1] ?? idx + 1);
    const paragraphs: string[] = [];
    for (const pm of xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
      const line = [...pm[1]!.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => decodeXmlEntities(t[1] ?? '')).join('').trim();
      if (line) paragraphs.push(line);
    }
    const notesXml = read(`ppt/notesSlides/notesSlide${num}.xml`) ?? '';
    const noteLines: string[] = [];
    for (const pm of notesXml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
      const line = [...pm[1]!.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => decodeXmlEntities(t[1] ?? '')).join('').trim();
      if (line && line !== String(num)) noteLines.push(line);
    }
    const [first, ...rest] = paragraphs;
    return {
      number: num,
      title: first ?? `Slide ${num}`,
      bullets: rest,
      notes: noteLines.join('\n'),
    };
  });

  return { type: 'presentation', slides };
}

export function parseEpub(read: ReadContainerEntry, listPaths: ListContainerPaths, fallbackTitle = 'Book'): ParsedEbook | null {
  const container = read('META-INF/container.xml');
  if (!container) return null;
  const opfPath = /\bfull-path="([^"]+)"/.exec(container)?.[1];
  if (!opfPath) return null;
  const opf = read(opfPath);
  if (!opf) return null;
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

  const title = decodeXmlEntities(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf)?.[1]?.trim() ?? fallbackTitle);
  const creator = decodeXmlEntities(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opf)?.[1]?.trim() ?? '');

  const manifest = new Map<string, string>();
  for (const it of opf.matchAll(/<item\b([^>]*)\/?>/g)) {
    const attrs = it[1] ?? '';
    const id = /\bid="([^"]+)"/.exec(attrs)?.[1];
    const href = /\bhref="([^"]+)"/.exec(attrs)?.[1];
    if (id && href) manifest.set(id, `${opfDir}${decodeURIComponent(href.split('#')[0]!)}`);
  }

  const spineIds = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map((m) => m[1]!);
  const candidatePaths = spineIds.length
    ? spineIds.flatMap((id) => (manifest.has(id) ? [manifest.get(id)!] : []))
    : listPaths().filter((p) => /\.(?:xhtml|html|htm)$/i.test(p));

  const chapters: ParsedEbook['chapters'] = [];
  candidatePaths.forEach((cp, idx) => {
    const html = read(cp);
    if (!html) return;
    const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
    const cleaned = body.replace(/<(?:script|style)\b[\s\S]*?<\/(?:script|style)>/gi, '');
    const heading = stripXmlTags(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(cleaned)?.[1] ?? '').trim();
    const paragraphs = stripXmlTags(cleaned)
      .split(/\n+/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (paragraphs.length === 0) return;
    chapters.push({
      id: `ch-${idx + 1}`,
      title: heading || `Chapter ${chapters.length + 1}`,
      paragraphs,
    });
  });

  return { type: 'ebook', title, creator, chapters };
}

export function parseOfficeContainer(ext: string, read: ReadContainerEntry, listPaths: ListContainerPaths, fallbackTitle: string): OfficeContent | null {
  const e = ext.toLowerCase();
  if (e === 'docx') return parseDocx(read, fallbackTitle);
  if (e === 'odt') return parseOdt(read, fallbackTitle);
  if (e === 'xlsx') return parseXlsx(read, listPaths);
  if (e === 'pptx') return parsePptx(read, listPaths);
  if (e === 'epub') return parseEpub(read, listPaths, fallbackTitle);
  return null;
}
