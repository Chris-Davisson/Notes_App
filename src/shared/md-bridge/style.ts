import type { Nodes, RootContent } from 'mdast';

/** Serializer choices that vary between files. Re-serialized blocks copy the habits of the text they replace. */
export interface MdStyle {
  bullet: '-' | '*' | '+';
  bulletOrdered: '.' | ')';
  incrementListMarker: boolean;
  listItemIndent: 'one' | 'tab';
  emphasis: '*' | '_';
  strong: '*' | '_';
  fences: boolean;
  fence: '`' | '~';
  rule: '-' | '*' | '_';
  setext: boolean;
  closeAtx: boolean;
  hardBreak: 'backslash' | 'spaces';
  tablePipeAlign: boolean;
  tableCellPadding: boolean;
}

/** Used for anything the text gives no evidence about, and for new notes. */
export const DEFAULT_STYLE: MdStyle = {
  bullet: '-',
  bulletOrdered: '.',
  incrementListMarker: true,
  listItemIndent: 'one',
  emphasis: '*',
  strong: '*',
  fences: true,
  fence: '`',
  rule: '-',
  setext: false,
  closeAtx: false,
  hardBreak: 'backslash',
  tablePipeAlign: true,
  tableCellPadding: true,
};

type Votes = { [K in keyof MdStyle]?: Map<MdStyle[K], number> };

/** Each choice the nodes show evidence for, by majority; ties go to the first seen. */
export function sniffStyle(nodes: readonly RootContent[], source: string): Partial<MdStyle> {
  const votes: Votes = {};
  const vote = <K extends keyof MdStyle>(key: K, value: MdStyle[K]) => {
    const tally = (votes[key] ??= new Map()) as Map<MdStyle[K], number>;
    tally.set(value, (tally.get(value) ?? 0) + 1);
  };
  const charAt = (node: Nodes, delta = 0) => {
    const s = node.position?.start.offset;
    return s === undefined ? '' : source.charAt(s + delta);
  };
  const lineAt = (offset: number) => {
    const end = source.indexOf('\n', offset);
    return source.slice(offset, end < 0 ? source.length : end).replace(/\r$/, '');
  };
  const visit = (node: Nodes) => {
    switch (node.type) {
      case 'list': {
        const lines = node.children.map((item) => (item.position?.start.offset === undefined ? '' : lineAt(item.position.start.offset)));
        const markers = lines.map((line) => (node.ordered ? /^(\d{1,9})([.)])( *)/ : /^([-*+])()( *)/).exec(line));
        const first = markers[0];
        if (!first) break;
        if (node.ordered) {
          vote('bulletOrdered', first[2] as MdStyle['bulletOrdered']);
          const second = markers[1];
          if (second) vote('incrementListMarker', second[1] !== first[1]);
        } else vote('bullet', first[1] as MdStyle['bullet']);
        const width = first[1]!.length + first[2]!.length;
        const spaces = first[3]!.length;
        if (spaces > 0 && spaces <= 4) vote('listItemIndent', spaces > 1 && (width + spaces) % 4 === 0 ? 'tab' : 'one');
        break;
      }
      case 'emphasis':
      case 'strong': {
        const c = charAt(node);
        if (c === '*' || c === '_') vote(node.type, c);
        break;
      }
      case 'code': {
        const c = charAt(node);
        const fenced = c === '`' || c === '~';
        vote('fences', fenced);
        if (fenced) vote('fence', c);
        break;
      }
      case 'thematicBreak': {
        const c = charAt(node);
        if (c === '-' || c === '*' || c === '_') vote('rule', c);
        break;
      }
      case 'heading': {
        const atx = charAt(node) === '#';
        if (node.depth <= 2) vote('setext', !atx);
        if (atx && node.position?.start.offset !== undefined) vote('closeAtx', /\s#+\s*$/.test(lineAt(node.position.start.offset)));
        break;
      }
      case 'break':
        vote('hardBreak', charAt(node) === '\\' ? 'backslash' : 'spaces');
        break;
      case 'table': {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined) break;
        const lines = source.slice(start, end).split(/\r?\n/);
        vote('tablePipeAlign', lines.every((l) => l.length === lines[0]!.length));
        vote('tableCellPadding', /\| | \|/.test(lines[0]!));
        break;
      }
    }
    if ('children' in node) for (const child of node.children) visit(child as Nodes);
  };
  nodes.forEach((n) => visit(n));
  const out: Partial<MdStyle> = {};
  for (const [key, tally] of Object.entries(votes) as [keyof MdStyle, Map<unknown, number>][]) {
    let best: unknown;
    let count = 0;
    for (const [value, n] of tally) if (n > count) [best, count] = [value, n];
    (out as Record<string, unknown>)[key] = best;
  }
  return out;
}

/** Layers evidence over a base style and repairs combinations the serializer rejects. */
export function resolveStyle(base: MdStyle, ...layers: Partial<MdStyle>[]): MdStyle {
  const style = Object.assign({ ...base }, ...layers) as MdStyle;
  if (style.rule === style.bullet) style.rule = style.bullet === '*' ? '-' : '*';
  return style;
}
