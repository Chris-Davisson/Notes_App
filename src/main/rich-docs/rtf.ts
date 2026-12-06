import type { BlockContent, Content, List, Root, RootContent, Table } from 'mdast';
import { itemsToMdast, type DocItem, type Para } from './blocks';
import { phrasingToSegments, type Segment } from './inline';

/* ------------------------------------------------------------------ read */

const SKIP = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
  'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl',
  'mmathPr', 'pgdsctbl', 'filetbl', 'revtbl', 'object', 'nonshppict', 'footnote', 'annotation', 'listtext', 'pntext', 'expandedcolortbl',
]);
const MONO = /courier|consol|menlo|monaco|mono/i;

interface State {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  font: number;
  /** Characters to skip after `\uN`. */
  uc: number;
  skip: boolean;
  link?: string;
}

interface ParaState {
  style: number;
  list: { level: number; ordered: boolean } | null;
  inTable: boolean;
  rule: boolean;
}

/** An RTF document as mdast. */
export function rtfToMdast(rtf: string): Root | null {
  if (!rtf.trimStart().startsWith('{\\rtf')) return null;
  const fonts = new Map<number, string>();
  const styles = new Map<number, string>();
  // Font and style names come from their tables before the body is read.
  for (const [num, name] of tableEntries(rtf, 'fonttbl', 'f')) fonts.set(num, name);
  for (const [num, name] of tableEntries(rtf, 'stylesheet', 's')) styles.set(num, name.toLowerCase());
  let codepage = 'windows-1252';
  const cp = /\\ansicpg(\d+)/.exec(rtf);
  if (cp) codepage = `windows-${cp[1]}`;
  let bytes: InstanceType<typeof TextDecoder>;
  try {
    bytes = new TextDecoder(codepage);
  } catch {
    bytes = new TextDecoder('windows-1252');
  }

  const items: DocItem[] = [];
  let para: Para = { kind: 'para', role: 'normal', segments: [] };
  let pstate: ParaState = { style: 0, list: null, inTable: false, rule: false };
  let listText = '';
  let row: Segment[][] = [];
  let table: Segment[][][] | null = null;
  let cell: Segment[] = [];
  const field: { url: string | null; inst: string } = { url: null, inst: '' };

  const flushTable = () => {
    if (table && table.length) items.push({ kind: 'table', rows: table });
    table = null;
  };
  const endPara = () => {
    if (pstate.inTable) {
      if (cell.length) cell.push({ text: ' ' });
      return;
    }
    flushTable();
    const name = styles.get(pstate.style) ?? '';
    const h = /heading\s*(\d)/.exec(name);
    if (h) Object.assign(para, { role: 'heading', depth: Number(h[1]) });
    else if (/quote/.test(name)) para.role = 'quote';
    else if (/code|preformatted/.test(name)) para.role = 'code';
    // A list paragraph is numbered when its style says so or its list text is a number or letter.
    if (pstate.list) para.list = { level: pstate.list.level, ordered: /number/.test(name) || /^\s*[0-9a-zA-Z]{1,4}[.)]/.test(listText) };
    else if (/list (number|bullet)/.test(name)) para.list = { level: 0, ordered: /number/.test(name) };
    listText = '';
    if (para.list) stripMarker(para);
    if (para.role === 'normal' && !para.list && pstate.rule && !para.segments.some((s) => s.text.trim())) para.role = 'rule';
    if (para.role === 'normal' && !para.list && para.segments.length && para.segments.every((s) => s.br || s.code || !s.text.trim()) && para.segments.some((s) => s.text.trim())) {
      para.role = 'code';
      for (const s of para.segments) s.code = false;
    }
    items.push(para);
    para = { kind: 'para', role: 'normal', segments: [] };
  };
  const out = () => (pstate.inTable ? cell : para.segments);
  const emit = (text: string, st: State) => {
    if (st.skip || !text) return;
    const target = out();
    const mono = MONO.test(fonts.get(st.font) ?? '');
    target.push({ text, ...(st.bold ? { bold: true } : {}), ...(st.italic ? { italic: true } : {}), ...(st.strike ? { strike: true } : {}), ...(mono ? { code: true } : {}), ...(st.link ? { link: st.link } : {}) });
  };

  const stack: State[] = [];
  let st: State = { bold: false, italic: false, strike: false, font: 0, uc: 1, skip: false };
  let pendingSkip = 0;
  // Destination being read for its text (fldinst, listtext) instead of shown.
  let capture: { kind: 'fldinst' | 'listtext'; depth: number } | null = null;
  let hexRun: number[] = [];
  const flushHex = () => {
    if (hexRun.length) {
      const t = bytes.decode(new Uint8Array(hexRun));
      hexRun = [];
      if (capture?.kind === 'fldinst') field.inst += t;
      else if (capture) listText += t;
      else emit(t, st);
    }
  };
  const text = (t: string) => {
    flushHex();
    if (pendingSkip > 0) {
      const n = Math.min(pendingSkip, t.length);
      pendingSkip -= n;
      t = t.slice(n);
    }
    if (!t) return;
    if (capture) {
      if (capture.kind === 'fldinst') field.inst += t;
      else listText += t;
    } else emit(t, st);
  };

  let i = 0;
  const n = rtf.length;
  let firstWordInGroup = false;
  while (i < n) {
    const c = rtf[i]!;
    if (c === '{') {
      flushHex();
      stack.push({ ...st });
      firstWordInGroup = true;
      i++;
      continue;
    }
    if (c === '}') {
      flushHex();
      if (capture && stack.length === capture.depth) {
        if (capture.kind === 'fldinst') field.url = /HYPERLINK\s+"([^"]+)"/.exec(field.inst)?.[1] ?? null;
        capture = null;
      }
      st = stack.pop() ?? st;
      i++;
      continue;
    }
    if (c === '\r' || c === '\n') {
      i++;
      continue;
    }
    if (c !== '\\') {
      let j = i;
      while (j < n && !'\\{}\r\n'.includes(rtf[j]!)) j++;
      firstWordInGroup = false;
      text(rtf.slice(i, j));
      i = j;
      continue;
    }
    // Control symbol or word.
    const next = rtf[i + 1];
    if (next === undefined) break;
    if (next === "'") {
      const hex = Number.parseInt(rtf.slice(i + 2, i + 4), 16);
      if (pendingSkip > 0) pendingSkip--;
      else if (!Number.isNaN(hex)) hexRun.push(hex);
      i += 4;
      continue;
    }
    if (!/[a-zA-Z]/.test(next)) {
      i += 2;
      if (next === '*') {
        // `{\*\dest`: the word after the star still opens the group.
        st.skip = true;
        continue;
      }
      firstWordInGroup = false;
      if (next === '\\' || next === '{' || next === '}') text(next);
      else if (next === '~') text('\u00a0');
      else if (next === '_') text('-');
      else if (next === '\n' || next === '\r') {
        flushHex();
        endPara();
      }
      continue;
    }
    const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i, i + 40))!;
    i += m[0].length;
    const word = m[1]!;
    const arg = m[2] === undefined ? null : Number(m[2]);
    const atStart = firstWordInGroup;
    firstWordInGroup = false;
    if (word !== 'u') flushHex();
    if (atStart && word === 'fldinst') {
      capture = { kind: 'fldinst', depth: stack.length };
      field.inst = '';
      st.skip = false;
      continue;
    }
    if (atStart && word === 'fldrslt') {
      st.skip = false;
      if (field.url) st.link = field.url;
      continue;
    }
    if (atStart && (word === 'listtext' || word === 'pntext')) {
      capture = { kind: 'listtext', depth: stack.length };
      listText = '';
      continue;
    }
    if (atStart && SKIP.has(word)) {
      st.skip = true;
      continue;
    }
    if (st.skip && !capture) continue;
    switch (word) {
      case 'par':
        endPara();
        break;
      case 'line':
        out().push({ text: '', br: true, ...(st.link ? { link: st.link } : {}) });
        break;
      case 'tab':
        text('\t');
        break;
      case 'emdash':
        text('—');
        break;
      case 'endash':
        text('–');
        break;
      case 'bullet':
        text('•');
        break;
      case 'lquote':
        text('‘');
        break;
      case 'rquote':
        text('’');
        break;
      case 'ldblquote':
        text('“');
        break;
      case 'rdblquote':
        text('”');
        break;
      case 'u': {
        let code = arg ?? 0;
        if (code < 0) code += 65536;
        flushHex();
        if (capture?.kind === 'fldinst') field.inst += String.fromCharCode(code);
        else if (capture) listText += String.fromCharCode(code);
        else emit(String.fromCharCode(code), st);
        pendingSkip = st.uc;
        break;
      }
      case 'uc':
        st.uc = arg ?? 1;
        break;
      case 'b':
        st.bold = arg !== 0;
        break;
      case 'i':
        st.italic = arg !== 0;
        break;
      case 'strike':
      case 'striked':
        st.strike = arg !== 0;
        break;
      case 'f':
        st.font = arg ?? 0;
        break;
      case 'plain':
        Object.assign(st, { bold: false, italic: false, strike: false, font: 0 });
        break;
      case 'pard':
        pstate = { style: 0, list: null, inTable: false, rule: false };
        break;
      case 's':
        pstate.style = arg ?? 0;
        break;
      case 'ls':
      case 'ilvl':
        pstate.list = { level: word === 'ilvl' ? (arg ?? 0) : (pstate.list?.level ?? 0), ordered: false };
        break;
      case 'brdrb':
        pstate.rule = true;
        break;
      case 'intbl':
        if (!pstate.inTable) {
          // The paragraph so far belongs before the table.
          if (para.segments.length) endPara();
          pstate.inTable = true;
          table ??= [];
        }
        break;
      case 'cell':
        row.push(cell);
        cell = [];
        break;
      case 'row':
        if (cell.length) {
          row.push(cell);
          cell = [];
        }
        (table ??= []).push(row);
        row = [];
        pstate.inTable = false;
        break;
      default:
        break;
    }
  }
  flushHex();
  if (para.segments.length) endPara();
  flushTable();
  // Trailing whitespace runs at a cell's edges.
  for (const it of items) if (it.kind === 'table') for (const r of it.rows) for (const c of r) trim(c);
  return itemsToMdast(items);
}

/** `{\\<dest> {\\<key>N ... Name;} ...}`: each entry's number and name, by brace matching. */
function tableEntries(rtf: string, dest: string, key: string): [number, string][] {
  const start = rtf.indexOf(`{\\${dest}`);
  if (start < 0) return [];
  let depth = 0;
  let end = start;
  for (let i = start; i < rtf.length; i++) {
    const c = rtf[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const inner = rtf.slice(start + dest.length + 2, end);
  const out: [number, string][] = [];
  depth = 0;
  let from = -1;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '{' && depth++ === 0) from = i;
    else if (c === '}' && --depth === 0 && from >= 0) {
      const entry = inner.slice(from + 1, i);
      const num = new RegExp(`\\\\${key}(\\d+)`).exec(entry);
      // The name: what is left after nested groups and control words, up to the semicolon.
      const name = entry.replace(/\{[^{}]*\}/g, '').replace(/\\[a-zA-Z]+-?\d* ?/g, '').replace(/\\./g, '').split(';')[0]!.trim();
      if (num) out.push([Number(num[1]), name]);
      else if (key === 's' && name) out.push([0, name]);
    }
  }
  // TextEdit writes its font table without a group per font.
  if (!out.length) {
    for (const entry of inner.split(';')) {
      const num = new RegExp(`\\\\${key}(\\d+)`).exec(entry);
      const name = entry.replace(/\\[a-zA-Z]+-?\d* ?/g, '').trim();
      if (num && name) out.push([Number(num[1]), name]);
    }
  }
  return out;
}

/** A list paragraph's marker written as text (`•\\t`, `2.\\t`): removed, and a number makes the list ordered. */
function stripMarker(para: Para): void {
  const lead = para.segments.slice(0, 4).map((x) => (x.br ? '\n' : x.text)).join('');
  const m = /^\s*([•◦▪\-*]|[0-9]{1,4}[.)]|[a-zA-Z][.)])\t/.exec(lead);
  if (!m) return;
  let left = m[0].length;
  while (left > 0 && para.segments.length) {
    const s = para.segments[0]!;
    if (s.text.length <= left) {
      left -= s.text.length;
      para.segments.shift();
    } else {
      s.text = s.text.slice(left);
      left = 0;
    }
  }
  if (/^[0-9a-zA-Z]/.test(m[1]!)) para.list = { ...para.list!, ordered: true };
}

function trim(cell: Segment[]): void {
  while (cell.length && !cell[cell.length - 1]!.br && !cell[cell.length - 1]!.text.trim()) cell.pop();
  const last = cell[cell.length - 1];
  if (last && !last.br) last.text = last.text.replace(/\s+$/, '');
}

/* ------------------------------------------------------------------ write */

/** RTF style numbers this writer uses; the reader maps them back through the stylesheet names. */
const STYLE = { normal: 0, quote: 7, code: 8, bullet: 20, number: 21 } as const;
/** Heading sizes in half-points, by depth. */
const HEADING_SIZE = [0, 36, 30, 26, 24, 22, 22];
const INDENT = 720;

function escapeRtf(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    if (ch === '\\' || ch === '{' || ch === '}') out += `\\${ch}`;
    else if (ch === '\t') out += '\\tab ';
    else if (code < 128) out += ch;
    else if (code < 0x10000) out += `\\u${code > 32767 ? code - 65536 : code}?`;
    else {
      // Outside the BMP: a surrogate pair.
      const hi = 0xd800 + ((code - 0x10000) >> 10);
      const lo = 0xdc00 + ((code - 0x10000) & 0x3ff);
      out += `\\u${hi - 65536}?\\u${lo - 65536}?`;
    }
  }
  return out;
}

function runs(segments: Segment[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < segments.length) {
    const link = segments[i]!.link;
    const group: Segment[] = [];
    while (i < segments.length && segments[i]!.link === link) group.push(segments[i++]!);
    const body = group
      .map((s) => {
        if (s.br) return '\\line ';
        const on = (s.bold ? '\\b' : '') + (s.italic ? '\\i' : '') + (s.strike ? '\\strike' : '') + (s.code ? '\\f1' : '');
        return on ? `{${on} ${escapeRtf(s.text)}}` : escapeRtf(s.text);
      })
      .join('');
    out.push(link ? `{\\field{\\*\\fldinst{HYPERLINK "${link.replace(/["\\{}]/g, '')}"}}{\\fldrslt{\\ul\\cf1 ${body}}}}` : body);
  }
  return out.join('');
}

class RtfWriter {
  out: string[] = [];

  blocks(nodes: readonly (RootContent | BlockContent | Content)[], quote = false): void {
    for (const n of nodes) this.block(n, quote);
  }

  para(props: string, segments: Segment[]): void {
    this.out.push(`\\pard\\plain${props} ${runs(segments)}\\par\n`);
  }

  block(n: RootContent | BlockContent | Content, quote: boolean): void {
    switch (n.type) {
      case 'heading':
        this.para(`\\s${n.depth}\\sb240\\sa60\\b\\fs${HEADING_SIZE[n.depth]}`, phrasingToSegments(n.children));
        break;
      case 'paragraph':
        this.para(quote ? `\\s${STYLE.quote}\\li${INDENT}\\i` : '\\sa120', phrasingToSegments(n.children));
        break;
      case 'blockquote':
        this.blocks(n.children, true);
        break;
      case 'callout':
        this.para(`\\s${STYLE.quote}\\li${INDENT}\\i`, phrasingToSegments(n.title));
        this.blocks(n.children, true);
        break;
      case 'list':
        this.list(n, 0);
        break;
      case 'code':
        for (const line of n.value.split('\n')) this.para(`\\s${STYLE.code}\\f1\\fs20`, [{ text: line }]);
        break;
      case 'thematicBreak':
        this.out.push('\\pard\\plain\\brdrb\\brdrs\\brdrw10\\brsp20 \\par\n');
        break;
      case 'table':
        this.table(n);
        break;
      case 'html':
        this.para('\\sa120', [{ text: n.value }]);
        break;
      default:
        if ('children' in n && Array.isArray(n.children)) this.blocks(n.children as RootContent[], quote);
    }
  }

  list(list: List, level: number): void {
    let k = list.start ?? 1;
    for (const item of list.children) {
      let first = true;
      for (const c of item.children) {
        if (c.type === 'list') {
          this.list(c, level + 1);
          continue;
        }
        const indent = INDENT * (level + 1);
        if (c.type === 'paragraph' && first) {
          const marker = list.ordered ? `${k}.` : ['\\u8226?', '\\u9702?', '\\u9642?'][level % 3];
          const check = item.checked === true ? '☒ ' : item.checked === false ? '☐ ' : '';
          const style = list.ordered ? STYLE.number : STYLE.bullet;
          // The marker is plain text, so every reader shows it without a list table; this reader strips it again.
          this.out.push(`\\pard\\plain\\s${style}\\ilvl${level}\\li${indent}\\fi-360 ${marker}\\tab ${runs([...(check ? [{ text: check }] : []), ...phrasingToSegments(c.children)])}\\par\n`);
        } else if (c.type === 'paragraph') this.para(`\\li${indent}`, phrasingToSegments(c.children));
        else this.block(c, false);
        first = false;
      }
      k++;
    }
  }

  table(t: Table): void {
    const width = Math.max(1, ...t.children.map((r) => r.children.length));
    const colW = Math.floor(9000 / width);
    const cellx = Array.from({ length: width }, (_, c) => `\\clbrdrt\\brdrs\\clbrdrl\\brdrs\\clbrdrb\\brdrs\\clbrdrr\\brdrs\\cellx${colW * (c + 1)}`).join('');
    t.children.forEach((row, r) => {
      const cells = Array.from({ length: width }, (_, c) => {
        const segs = phrasingToSegments(row.children[c]?.children ?? []);
        return `\\pard\\plain\\intbl ${r === 0 ? `{\\b ${runs(segs)}}` : runs(segs)}\\cell`;
      }).join('');
      this.out.push(`\\trowd\\trgaph108${cellx}\n${cells}\\row\n`);
    });
    this.out.push('\\pard\n');
  }
}

/** Writes mdast as RTF that Word, TextEdit and Pages open, and that this reader reads back the same. */
export function mdastToRtf(root: Root): string {
  const w = new RtfWriter();
  w.blocks(root.children);
  const sheet = [
    `{\\s0 Normal;}`,
    ...[1, 2, 3, 4, 5, 6].map((d) => `{\\s${d}\\b\\fs${HEADING_SIZE[d]} heading ${d};}`),
    `{\\s${STYLE.quote}\\li${INDENT}\\i Quote;}`,
    `{\\s${STYLE.code}\\f1\\fs20 Source Code;}`,
    `{\\s${STYLE.bullet} List Bullet;}`,
    `{\\s${STYLE.number} List Number;}`,
  ].join('');
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\fonttbl{\\f0\\fswiss Helvetica;}{\\f1\\fmodern Courier New;}}\n{\\colortbl;\\red5\\green99\\blue193;}\n{\\stylesheet${sheet}}\n\\f0\\fs24\n${w.out.join('')}}\n`;
}
