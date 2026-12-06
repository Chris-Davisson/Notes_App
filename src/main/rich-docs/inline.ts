import type { PhrasingContent } from 'mdast';

/** One run of text with its marks, as Word and RTF both store inline formatting. */
export interface Segment {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string;
  /** A line break (`text` is ignored). */
  br?: boolean;
}

const same = (a: Segment, b: Segment) => !a.br && !b.br && !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.strike === !!b.strike && !!a.code === !!b.code && a.link === b.link;

/** Turns runs into mdast phrasing: neighbouring runs with the same marks merge, and spaces move outside emphasis so the Markdown stays valid. */
export function segmentsToPhrasing(input: Segment[]): PhrasingContent[] {
  const merged: Segment[] = [];
  for (const s of input) {
    if (!s.br && s.text === '') continue;
    const last = merged[merged.length - 1];
    if (last && same(last, s)) last.text += s.text;
    else merged.push({ ...s });
  }
  while (merged.length && merged[merged.length - 1]!.br) merged.pop();
  const out: PhrasingContent[] = [];
  let linkRun: { url: string; children: PhrasingContent[] } | null = null;
  const push = (node: PhrasingContent, url: string | undefined) => {
    if (url) {
      if (!linkRun || linkRun.url !== url) {
        linkRun = { url, children: [] };
        out.push({ type: 'link', url, children: linkRun.children });
      }
      linkRun.children.push(node);
    } else {
      linkRun = null;
      out.push(node);
    }
  };
  for (const s of merged) {
    if (s.br) {
      push({ type: 'break' }, s.link);
      continue;
    }
    if (s.code) {
      if (s.text.trim()) push({ type: 'inlineCode', value: s.text }, s.link);
      else push({ type: 'text', value: s.text }, s.link);
      continue;
    }
    const marked = s.bold || s.italic || s.strike;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s.text)!;
    const [lead, core, trail] = [m[1]!, m[2]!, m[3]!];
    if (!marked || !core) {
      push({ type: 'text', value: s.text }, s.link);
      continue;
    }
    if (lead) push({ type: 'text', value: lead }, s.link);
    let node: PhrasingContent = { type: 'text', value: core };
    if (s.italic) node = { type: 'emphasis', children: [node] };
    if (s.bold) node = { type: 'strong', children: [node] };
    if (s.strike) node = { type: 'delete', children: [node] };
    push(node, s.link);
    if (trail) push({ type: 'text', value: trail }, s.link);
  }
  return out;
}

export interface Marks {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string;
}

/** Walks mdast phrasing into runs, the inverse of `segmentsToPhrasing`. Images and wikilinks become their text. */
export function phrasingToSegments(nodes: readonly PhrasingContent[], marks: Marks = {}, out: Segment[] = []): Segment[] {
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        n.value.split('\n').forEach((part, i) => {
          if (i > 0) out.push({ text: '', br: true });
          if (part) out.push({ text: part, ...marks });
        });
        break;
      case 'strong':
        phrasingToSegments(n.children, { ...marks, bold: true }, out);
        break;
      case 'emphasis':
        phrasingToSegments(n.children, { ...marks, italic: true }, out);
        break;
      case 'delete':
        phrasingToSegments(n.children, { ...marks, strike: true }, out);
        break;
      case 'inlineCode':
        out.push({ text: n.value, ...marks, code: true });
        break;
      case 'link':
        phrasingToSegments(n.children, { ...marks, link: n.url }, out);
        break;
      case 'break':
        out.push({ text: '', br: true });
        break;
      case 'image':
        out.push({ text: n.alt || n.url, ...marks, link: n.url });
        break;
      case 'wikiLink':
        out.push({ text: `${n.embed ? '!' : ''}[[${n.value}]]`, ...marks });
        break;
      case 'html':
        out.push({ text: n.value, ...marks });
        break;
      default:
        if ('children' in n && Array.isArray(n.children)) phrasingToSegments(n.children as PhrasingContent[], marks, out);
        else if ('value' in n && typeof n.value === 'string') out.push({ text: n.value, ...marks });
    }
  }
  return out;
}
