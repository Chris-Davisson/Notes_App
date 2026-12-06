import type { BlockContent, Content, List, PhrasingContent, Root, RootContent, Table } from 'mdast';
import { itemsToMdast, type DocItem, type Para } from './blocks';
import { phrasingToSegments, type Segment } from './inline';
import { child, elements, escapeXml, isOn, parseXml, textOf, type XmlElement } from './xml';
import { readZip, writeZip, type ZipEntry } from './zip';

const MONO = /consol|courier|menlo|monaco|mono|source code|fira code|lucida console/i;
const dec = new TextDecoder();
const enc = new TextEncoder();

/* ------------------------------------------------------------------ read */

interface Context {
  rels: Map<string, string>;
  /** numId → per-level ordered flag. */
  numbering: Map<string, boolean[]>;
  /** styleId → lower-case style name and its own list numbering, if any. */
  styles: Map<string, { name: string; numId?: string; basedOn?: string }>;
}

/** A .docx package as mdast. Null if it is not a Word document. */
export function docxToMdast(bytes: Uint8Array): Root | null {
  const zip = readZip(bytes);
  const part = (p: string) => {
    const e = zip?.find((z) => z.path === p);
    return e ? dec.decode(e.data) : null;
  };
  const docXml = part('word/document.xml');
  if (!docXml) return null;
  const ctx: Context = { rels: new Map(), numbering: new Map(), styles: new Map() };
  const rels = part('word/_rels/document.xml.rels');
  if (rels) for (const r of elements(parseXml(rels))) if (r.attrs.Id && r.attrs.Target) ctx.rels.set(r.attrs.Id, r.attrs.Target);
  const numbering = part('word/numbering.xml');
  if (numbering) {
    const root = parseXml(numbering);
    const abstract = new Map<string, boolean[]>();
    for (const a of elements(root).filter((e) => e.name === 'w:abstractNum')) {
      const levels: boolean[] = [];
      for (const lvl of elements(a).filter((e) => e.name === 'w:lvl')) {
        const fmt = child(lvl, 'w:numFmt')?.attrs['w:val'] ?? 'bullet';
        levels[Number(lvl.attrs['w:ilvl'] ?? 0)] = fmt !== 'bullet' && fmt !== 'none';
      }
      abstract.set(a.attrs['w:abstractNumId'] ?? '', levels);
    }
    for (const n of elements(root).filter((e) => e.name === 'w:num')) {
      ctx.numbering.set(n.attrs['w:numId'] ?? '', abstract.get(child(n, 'w:abstractNumId')?.attrs['w:val'] ?? '') ?? []);
    }
  }
  const styles = part('word/styles.xml');
  if (styles) {
    for (const s of elements(parseXml(styles)).filter((e) => e.name === 'w:style')) {
      const numId = child(child(s, 'w:pPr'), 'w:numPr') && child(child(child(s, 'w:pPr'), 'w:numPr'), 'w:numId')?.attrs['w:val'];
      ctx.styles.set(s.attrs['w:styleId'] ?? '', {
        name: (child(s, 'w:name')?.attrs['w:val'] ?? '').toLowerCase(),
        ...(numId ? { numId } : {}),
        ...(child(s, 'w:basedOn') ? { basedOn: child(s, 'w:basedOn')!.attrs['w:val'] } : {}),
      });
    }
  }
  const body = child(parseXml(docXml), 'w:body');
  const items: DocItem[] = [];
  for (const el of blockChildren(body)) {
    if (el.name === 'w:p') items.push(readPara(el, ctx));
    else if (el.name === 'w:tbl') items.push(readTable(el, ctx));
  }
  return itemsToMdast(items);
}

/** Body-level blocks, looking through content controls and tracked insertions. */
function blockChildren(el: XmlElement | undefined): XmlElement[] {
  const out: XmlElement[] = [];
  for (const c of elements(el)) {
    if (c.name === 'w:p' || c.name === 'w:tbl') out.push(c);
    else if (c.name === 'w:sdt') out.push(...blockChildren(child(c, 'w:sdtContent')));
    else if (c.name === 'w:ins' || c.name === 'w:customXml') out.push(...blockChildren(c));
  }
  return out;
}

function styleRole(ctx: Context, id: string | undefined): Pick<Para, 'role' | 'depth'> {
  for (let s = id, guard = 0; s && guard < 8; guard++) {
    const st = ctx.styles.get(s);
    const name = st?.name ?? s.toLowerCase();
    const h = /^heading\s*(\d)$/.exec(name);
    if (h) return { role: 'heading', depth: Number(h[1]) };
    if (name === 'title') return { role: 'heading', depth: 1 };
    if (name === 'subtitle') return { role: 'heading', depth: 2 };
    if (/quote|block text/.test(name)) return { role: 'quote' };
    if (/code|preformatted|source/.test(name)) return { role: 'code' };
    s = st?.basedOn;
  }
  return { role: 'normal' };
}

function readPara(p: XmlElement, ctx: Context): Para {
  const pPr = child(p, 'w:pPr');
  const styleId = child(pPr, 'w:pStyle')?.attrs['w:val'];
  const para: Para = { kind: 'para', ...styleRole(ctx, styleId), segments: [] };
  const outline = child(pPr, 'w:outlineLvl')?.attrs['w:val'];
  if (para.role === 'normal' && outline !== undefined && Number(outline) < 6) Object.assign(para, { role: 'heading', depth: Number(outline) + 1 });
  const numPr = child(pPr, 'w:numPr');
  const numId = child(numPr, 'w:numId')?.attrs['w:val'] ?? (styleId ? ctx.styles.get(styleId)?.numId : undefined);
  if (numId && numId !== '0' && para.role !== 'heading') {
    const level = Number(child(numPr, 'w:ilvl')?.attrs['w:val'] ?? 0);
    para.list = { level, ordered: ctx.numbering.get(numId)?.[level] ?? false };
  }
  collectRuns(p, ctx, para.segments, undefined, { field: null });
  if (para.role === 'normal' && !para.list && !para.segments.some((s) => s.text.trim()) && child(child(pPr, 'w:pBdr'), 'w:bottom')) para.role = 'rule';
  // A paragraph whose every run is in a monospace font is code.
  if (para.role === 'normal' && !para.list && para.segments.length && para.segments.every((s) => s.br || s.code || !s.text.trim())) {
    para.role = 'code';
    for (const s of para.segments) s.code = false;
  }
  return para;
}

interface FieldState {
  field: { url: string | null; phase: 'instr' | 'result' } | null;
}

function collectRuns(el: XmlElement, ctx: Context, out: Segment[], link: string | undefined, state: FieldState): void {
  for (const c of elements(el)) {
    switch (c.name) {
      case 'w:r':
        readRun(c, out, link ?? (state.field?.phase === 'result' ? (state.field.url ?? undefined) : undefined), state);
        break;
      case 'w:hyperlink': {
        const id = c.attrs['r:id'];
        const url = id ? ctx.rels.get(id) : c.attrs['w:anchor'] ? `#${c.attrs['w:anchor']}` : undefined;
        collectRuns(c, ctx, out, url ?? link, state);
        break;
      }
      case 'w:fldSimple': {
        const url = /HYPERLINK\s+"([^"]+)"/.exec(c.attrs['w:instr'] ?? '')?.[1];
        collectRuns(c, ctx, out, url ?? link, state);
        break;
      }
      case 'w:ins':
      case 'w:smartTag':
      case 'w:customXml':
      case 'w:bdo':
      case 'w:dir':
        collectRuns(c, ctx, out, link, state);
        break;
      case 'w:sdt':
        collectRuns(child(c, 'w:sdtContent') ?? c, ctx, out, link, state);
        break;
      default:
        break;
    }
  }
}

function readRun(r: XmlElement, out: Segment[], link: string | undefined, state: FieldState): void {
  const rPr = child(r, 'w:rPr');
  const font = child(rPr, 'w:rFonts');
  const marks = {
    ...(isOn(child(rPr, 'w:b')) ? { bold: true } : {}),
    ...(isOn(child(rPr, 'w:i')) ? { italic: true } : {}),
    ...(isOn(child(rPr, 'w:strike')) || isOn(child(rPr, 'w:dstrike')) ? { strike: true } : {}),
    ...(font && MONO.test(font.attrs['w:ascii'] ?? font.attrs['w:hAnsi'] ?? '') ? { code: true } : {}),
    ...(link ? { link } : {}),
  };
  for (const c of elements(r)) {
    if (c.name === 'w:fldChar') {
      const type = c.attrs['w:fldCharType'];
      if (type === 'begin') state.field = { url: null, phase: 'instr' };
      else if (type === 'separate' && state.field) state.field.phase = 'result';
      else if (type === 'end') state.field = null;
    } else if (c.name === 'w:instrText') {
      if (state.field) state.field.url = /HYPERLINK\s+"([^"]+)"/.exec(textOf(c))?.[1] ?? state.field.url;
    } else if (state.field?.phase === 'instr') {
      continue;
    } else if (c.name === 'w:t') out.push({ text: textOf(c), ...marks });
    else if (c.name === 'w:tab') out.push({ text: '\t', ...marks });
    else if (c.name === 'w:noBreakHyphen') out.push({ text: '-', ...marks });
    else if ((c.name === 'w:br' && c.attrs['w:type'] !== 'page' && c.attrs['w:type'] !== 'column') || c.name === 'w:cr') out.push({ text: '', br: true, ...(link ? { link } : {}) });
  }
}

function readTable(tbl: XmlElement, ctx: Context): DocItem {
  const rows: Segment[][][] = [];
  for (const tr of elements(tbl).filter((e) => e.name === 'w:tr')) {
    const row: Segment[][] = [];
    for (const tc of elements(tr).filter((e) => e.name === 'w:tc' || e.name === 'w:sdt')) {
      const cell: Segment[] = [];
      const paras = blockChildren(tc.name === 'w:sdt' ? child(tc, 'w:sdtContent') : tc);
      paras.forEach((p, i) => {
        if (i > 0) cell.push({ text: '', br: true });
        if (p.name === 'w:p') collectRuns(p, ctx, cell, undefined, { field: null });
        else cell.push({ text: textOf(p) });
      });
      // A GFM cell holds one line: line breaks become spaces.
      row.push(cell.map((s) => (s.br ? { text: ' ' } : s)));
    }
    if (row.length) rows.push(row);
  }
  return { kind: 'table', rows };
}

/* ------------------------------------------------------------------ write */

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const HYPERLINK_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';
const NUMBERING_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
const STYLES_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles';
const NUMBERING_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml';
const CODE_FONT = 'Consolas';
/** Twentieths of a point per list level. */
const LIST_INDENT = 720;

/** The styles this writer refers to, added to a document's styles when missing. */
const STYLE_DEFS: Record<string, string> = {
  Heading1: heading(1, 32),
  Heading2: heading(2, 28),
  Heading3: heading(3, 26),
  Heading4: heading(4, 24),
  Heading5: heading(5, 22),
  Heading6: heading(6, 22),
  Quote: `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="${LIST_INDENT}"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>`,
  SourceCode: `<w:style w:type="paragraph" w:styleId="SourceCode"><w:name w:val="Source Code"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:rFonts w:ascii="${CODE_FONT}" w:hAnsi="${CODE_FONT}"/><w:sz w:val="20"/></w:rPr></w:style>`,
  ListParagraph: `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/><w:ind w:left="${LIST_INDENT}"/></w:pPr></w:style>`,
  Hyperlink: `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>`,
};

function heading(n: number, halfPoints: number): string {
  return `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="60"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${halfPoints}"/></w:rPr></w:style>`;
}

class Writer {
  body: string[] = [];
  links = new Map<string, string>();
  /** Ordered lists each get their own numbering instance, so numbers restart. */
  orderedNums: number[] = [];
  private nextNum = 3;

  constructor(private readonly relPrefix: string) {}

  linkId(url: string): string {
    let id = this.links.get(url);
    if (!id) {
      id = `${this.relPrefix}${this.links.size + 1}`;
      this.links.set(url, id);
    }
    return id;
  }

  blocks(nodes: readonly (RootContent | BlockContent | Content)[], quote = false): void {
    for (const n of nodes) this.block(n, quote);
  }

  block(n: RootContent | BlockContent | Content, quote: boolean): void {
    switch (n.type) {
      case 'heading':
        this.para(`<w:pStyle w:val="Heading${n.depth}"/>`, n.children);
        break;
      case 'paragraph':
        this.para(quote ? '<w:pStyle w:val="Quote"/>' : '', n.children);
        break;
      case 'blockquote':
        this.blocks(n.children, true);
        break;
      case 'callout':
        this.para('<w:pStyle w:val="Quote"/>', n.title);
        this.blocks(n.children, true);
        break;
      case 'list':
        this.list(n, 0);
        break;
      case 'code':
        for (const line of n.value.split('\n')) this.body.push(`<w:p><w:pPr><w:pStyle w:val="SourceCode"/></w:pPr>${this.runs([{ text: line }], '')}</w:p>`);
        break;
      case 'thematicBreak':
        this.body.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:p>');
        break;
      case 'table':
        this.table(n);
        break;
      case 'html':
        this.para('', [{ type: 'text', value: n.value }]);
        break;
      default:
        if ('children' in n && Array.isArray(n.children)) this.blocks(n.children as RootContent[], quote);
    }
  }

  list(list: List, level: number): void {
    let numId = 1;
    if (list.ordered) {
      numId = this.nextNum++;
      this.orderedNums.push(numId);
    }
    for (const item of list.children) {
      let first = true;
      const mark = item.checked === true ? '☒ ' : item.checked === false ? '☐ ' : '';
      for (const c of item.children) {
        if (c.type === 'list') {
          this.list(c, level + 1);
          continue;
        }
        if (c.type === 'paragraph' && first) {
          const lead: PhrasingContent[] = mark ? [{ type: 'text', value: mark }] : [];
          this.para(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${Math.min(level, 8)}"/><w:numId w:val="${numId}"/></w:numPr>`, [...lead, ...c.children]);
        } else if (c.type === 'paragraph') {
          this.para(`<w:pStyle w:val="ListParagraph"/><w:ind w:left="${LIST_INDENT * (level + 1)}"/>`, c.children);
        } else this.block(c, false);
        first = false;
      }
      if (first) this.para(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${Math.min(level, 8)}"/><w:numId w:val="${numId}"/></w:numPr>`, []);
    }
  }

  table(t: Table): void {
    const rows = t.children.map((row, r) => {
      const cells = row.children.map((cell) => `<w:tc><w:p>${this.runs(phrasingToSegments(cell.children), r === 0 ? '<w:b/>' : '')}</w:p></w:tc>`).join('');
      return `<w:tr>${r === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`;
    });
    const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`;
    this.body.push(
      `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders></w:tblPr>${rows.join('')}</w:tbl>`,
    );
  }

  para(pPr: string, children: readonly PhrasingContent[]): void {
    this.body.push(`<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${this.runs(phrasingToSegments(children), '')}</w:p>`);
  }

  runs(segments: Segment[], extraRPr: string): string {
    const out: string[] = [];
    let i = 0;
    while (i < segments.length) {
      const link = segments[i]!.link;
      const group: Segment[] = [];
      while (i < segments.length && segments[i]!.link === link) group.push(segments[i++]!);
      const runs = group.map((s) => this.run(s, extraRPr, !!link)).join('');
      if (!link) out.push(runs);
      else if (link.startsWith('#')) out.push(`<w:hyperlink w:anchor="${escapeXml(link.slice(1))}">${runs}</w:hyperlink>`);
      else out.push(`<w:hyperlink r:id="${this.linkId(link)}">${runs}</w:hyperlink>`);
    }
    return out.join('');
  }

  run(s: Segment, extraRPr: string, linked: boolean): string {
    const rPr =
      (linked ? '<w:rStyle w:val="Hyperlink"/>' : '') +
      (s.code ? `<w:rFonts w:ascii="${CODE_FONT}" w:hAnsi="${CODE_FONT}" w:cs="${CODE_FONT}"/>` : '') +
      (s.bold ? '<w:b/>' : '') +
      (s.italic ? '<w:i/>' : '') +
      (s.strike ? '<w:strike/>' : '') +
      extraRPr;
    const props = rPr ? `<w:rPr>${rPr}</w:rPr>` : '';
    if (s.br) return `<w:r>${props}<w:br/></w:r>`;
    const parts = s.text.split('\t').map((t) => (t ? `<w:t xml:space="preserve">${escapeXml(t)}</w:t>` : ''));
    return `<w:r>${props}${parts.join('<w:tab/>')}</w:r>`;
  }
}

function numberingXml(orderedNums: number[]): string {
  const levels = (ordered: boolean) =>
    Array.from({ length: 9 }, (_, l) => {
      const fmt = ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][l % 3] : 'bullet';
      const text = ordered ? `%${l + 1}.` : ['•', '◦', '▪'][l % 3];
      return `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${LIST_INDENT * (l + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
    }).join('');
  const nums = [`<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>`, ...orderedNums.map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="2"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`)];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="${W_NS}"><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels(false)}</w:abstractNum><w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/>${levels(true)}</w:abstractNum>${nums.join('')}</w:numbering>`;
}

const DEFAULT_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="${W_NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;

const SECT = '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>';

/**
 * Writes mdast as a .docx. With the file's current bytes, the package is kept
 * (styles, theme, page setup, headers, images, properties) and only the body,
 * numbering and hyperlink relationships are rewritten.
 */
export function mdastToDocx(root: Root, original: Uint8Array | null): Uint8Array {
  const entries: ZipEntry[] = (original && original.length ? readZip(original) : null) ?? [];
  const get = (p: string) => entries.find((e) => e.path === p);
  const set = (p: string, text: string) => {
    const data = enc.encode(text);
    const e = get(p);
    if (e) e.data = data;
    else entries.push({ path: p, data });
  };
  const keep = get('word/document.xml');
  const writer = new Writer('rIdNotesLink');
  writer.blocks(root.children);

  // The document element: the original's, so its namespace declarations stay.
  let open = `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}">`;
  let sect = SECT;
  if (keep) {
    const xml = dec.decode(keep.data);
    open = /<w:document\b[^>]*>/.exec(xml)?.[0] ?? open;
    if (!/xmlns:r=/.test(open)) open = open.replace(/>$/, ` xmlns:r="${R_NS}">`);
    const sects = [...xml.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>|<w:sectPr\b[^>]*\/>/g)];
    sect = sects[sects.length - 1]?.[0] ?? SECT;
  }
  set('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${open}<w:body>${writer.body.join('')}${sect}</w:body></w:document>`);

  // Styles: the original's, plus any this writer uses that it lacks.
  const stylesEntry = get('word/styles.xml');
  let styles = stylesEntry ? dec.decode(stylesEntry.data) : DEFAULT_STYLES;
  const missing = Object.entries(STYLE_DEFS)
    .filter(([id]) => !new RegExp(`w:styleId="${id}"`).test(styles))
    .map(([, def]) => def);
  if (missing.length) styles = styles.replace(/<\/w:styles>\s*$/, `${missing.join('')}</w:styles>`);
  set('word/styles.xml', styles);
  set('word/numbering.xml', numberingXml(writer.orderedNums));

  // Document relationships: drop this writer's old hyperlinks, add the current ones, and make sure styles and numbering are linked.
  const relsEntry = get('word/_rels/document.xml.rels');
  let rels = relsEntry
    ? dec.decode(relsEntry.data)
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  rels = rels.replace(/<Relationship\b[^>]*Id="rIdNotesLink\d+"[^>]*\/>/g, '');
  const add: string[] = [];
  if (!rels.includes(STYLES_REL)) add.push(`<Relationship Id="rIdNotesStyles" Type="${STYLES_REL}" Target="styles.xml"/>`);
  if (!rels.includes(NUMBERING_REL)) add.push(`<Relationship Id="rIdNotesNumbering" Type="${NUMBERING_REL}" Target="numbering.xml"/>`);
  for (const [url, id] of writer.links) add.push(`<Relationship Id="${id}" Type="${HYPERLINK_REL}" Target="${escapeXml(url)}" TargetMode="External"/>`);
  rels = rels.replace(/<\/Relationships>\s*$/, `${add.join('')}</Relationships>`);
  set('word/_rels/document.xml.rels', rels);

  const typesEntry = get('[Content_Types].xml');
  let types = typesEntry
    ? dec.decode(typesEntry.data)
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>';
  if (!types.includes('/word/numbering.xml')) types = types.replace(/<\/Types>\s*$/, `<Override PartName="/word/numbering.xml" ContentType="${NUMBERING_TYPE}"/></Types>`);
  set('[Content_Types].xml', types);
  if (!get('_rels/.rels')) {
    set(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
  }
  // [Content_Types].xml first, as Word writes it.
  entries.sort((a, b) => (a.path === '[Content_Types].xml' ? -1 : b.path === '[Content_Types].xml' ? 1 : 0));
  return writeZip(entries);
}
