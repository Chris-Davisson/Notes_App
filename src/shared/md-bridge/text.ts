import type { Node as PmNode } from 'prosemirror-model';
import type { TextLoadResult, TextSaveResult, TextSession } from '../../contracts';
import { textSchema } from './schema';

/**
 * `.txt` in the rich editor (Phase 4 decision 7). Each line is one paragraph;
 * the line breaks between them are kept as they were, so untouched lines and
 * their endings write back byte for byte.
 */
class Session implements TextSession {
  declare readonly __brand: 'TextSession';
  constructor(
    readonly text: string,
    readonly lines: readonly string[],
    /** `breaks[i]` follows `lines[i]`; one fewer than lines. */
    readonly breaks: readonly string[],
    /** Line break for new lines: the file's majority, LF when it has none. */
    readonly lineBreak: string,
  ) {}
}

/** Above this many cells the changed middle of a save is not aligned line by line; new breaks use the majority. */
const ALIGN_CELLS = 1_000_000;

function split(text: string): Session {
  const lines: string[] = [];
  const breaks: string[] = [];
  const re = /\r\n|\n/g;
  let start = 0;
  let crlf = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    lines.push(text.slice(start, m.index));
    breaks.push(m[0]);
    if (m[0] === '\r\n') crlf++;
    start = m.index + m[0].length;
  }
  lines.push(text.slice(start));
  return new Session(text, lines, breaks, crlf > breaks.length - crlf ? '\r\n' : '\n');
}

export function loadText(text: string): TextLoadResult {
  const session = split(text);
  const { paragraph } = textSchema.nodes;
  const doc = textSchema.nodes.doc!.create(
    null,
    session.lines.map((line) => paragraph!.create(null, line ? textSchema.text(line) : null)),
  );
  return { session, doc };
}

/** Old line index for each new line, or -1 where the new line is not an old one. */
function align(a: readonly string[], b: readonly string[]): number[] {
  const out = new Array<number>(b.length).fill(-1);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) out[pre] = pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) {
    out[b.length - 1 - suf] = a.length - 1 - suf;
    suf++;
  }
  const x = a.slice(pre, a.length - suf);
  const y = b.slice(pre, b.length - suf);
  if (x.length * y.length > ALIGN_CELLS || x.length === 0 || y.length === 0) return out;
  const lcs: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) lcs[i]![j] = x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  }
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      out[pre + j] = pre + i;
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

/**
 * Between two aligned lines, the unaligned new lines take the places of the
 * unaligned old ones in order, so an edited line keeps its old line break.
 */
function pairGaps(from: number[], oldCount: number): number[] {
  const out = [...from];
  let prevOld = -1;
  let gap: number[] = [];
  const close = (nextOld: number) => {
    for (let k = 0; k < gap.length && prevOld + 1 + k < nextOld; k++) out[gap[k]!] = prevOld + 1 + k;
    gap = [];
  };
  for (let j = 0; j < from.length; j++) {
    if (from[j]! < 0) {
      gap.push(j);
      continue;
    }
    close(from[j]!);
    prevOld = from[j]!;
  }
  close(oldCount);
  return out;
}

export function saveText(session: TextSession, doc: PmNode): TextSaveResult {
  if (!(session instanceof Session)) throw new Error('md-bridge: saveText needs a session returned by loadText');
  const s = session;
  const lines: string[] = [];
  doc.forEach((p) => lines.push(p.textContent));
  const same = lines.length === s.lines.length && lines.every((l, i) => l === s.lines[i]);
  if (same) return { mode: 'unchanged', text: s.text, session: s };
  const from = pairGaps(align(s.lines, lines), s.lines.length);
  let text = '';
  for (let j = 0; j < lines.length; j++) {
    text += lines[j];
    if (j === lines.length - 1) break;
    const i = from[j]!;
    // A kept line keeps the break that followed it, unless it was the old last line.
    text += i >= 0 && i < s.breaks.length ? s.breaks[i] : s.lineBreak;
  }
  return { mode: 'lines', text, session: split(text) };
}
