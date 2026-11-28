import type { Nodes } from 'mdast';
import { stripPositions } from './strip';

/** Inline wrappers ProseMirror stores as a flat mark set, so their nesting order is not kept. */
const MARK_WRAPPERS = new Set(['emphasis', 'strong', 'delete', 'link', 'linkReference']);

export type CompareResult = { equal: true; markOrderNormalized: boolean } | { equal: false; detail: string };

/**
 * Structural mdast equality, ignoring `position` (VISION Clarification 1,
 * semantic gate). One documented equivalence: a chain of mark wrappers that
 * cover exactly the same content (`**_a_**` vs `_**a**_`) compares as a set.
 * `markOrderNormalized` reports when that equivalence was needed.
 */
export function compareMdast(a: Nodes, b: Nodes): CompareResult {
  const sa = stripPositions(a);
  const sb = stripPositions(b);
  const strict = firstDifference(sa, sb, 'root');
  if (strict === null) return { equal: true, markOrderNormalized: false };
  const loose = firstDifference(canonical(sa as unknown as Loose), canonical(sb as unknown as Loose), 'root');
  return loose === null ? { equal: true, markOrderNormalized: true } : { equal: false, detail: loose };
}

function firstDifference(a: unknown, b: unknown, path: string): string | null {
  if (a === b) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return `${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array vs object`;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = firstDifference(a[i], b[i], `${path}[${i}]${label(a[i] ?? b[i])}`);
      if (d) return d;
    }
    return null;
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
  for (const key of keys) {
    // Absent and null mean the same thing for optional mdast fields.
    if ((ra[key] ?? null) === null && (rb[key] ?? null) === null) continue;
    const d = firstDifference(ra[key], rb[key], key === 'children' ? path : `${path}.${key}`);
    if (d) return d;
  }
  return null;
}

function label(node: unknown): string {
  return typeof node === 'object' && node !== null && 'type' in node ? `(${String((node as { type: unknown }).type)})` : '';
}

type Loose = { type: string; children?: Loose[]; [key: string]: unknown };

function canonical(node: Loose): Loose {
  if (!node.children) return node;
  if (MARK_WRAPPERS.has(node.type)) {
    const chain: Loose[] = [];
    let cur: Loose = node;
    while (MARK_WRAPPERS.has(cur.type) && cur.children?.length === 1) {
      chain.push(cur);
      cur = cur.children[0]!;
    }
    if (MARK_WRAPPERS.has(cur.type)) chain.push(cur);
    if (chain.length > 1) {
      const inner = canonical({ ...chain[chain.length - 1]!, type: '__inner' });
      const sorted = chain.map(({ children: _c, ...rest }) => rest).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
      let built: Loose = { ...sorted[sorted.length - 1]!, children: inner.children ?? [] };
      for (let i = sorted.length - 2; i >= 0; i--) built = { ...sorted[i]!, children: [built] };
      return built;
    }
  }
  return { ...node, children: node.children.map(canonical) };
}
