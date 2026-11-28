/**
 * Block: conflict-bar. A line diff for the normalization bar: what a
 * whole-file save would change, as removed and added lines with a little
 * context (VISION Clarification 1, Phase 4 decision 5).
 */
export interface DiffLine {
  kind: 'same' | 'removed' | 'added' | 'gap';
  text: string;
}

/** Above this many cells the middle is shown as all removed then all added. */
const ALIGN_CELLS = 1_000_000;
const CONTEXT = 2;

export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const x = a.slice(pre, a.length - suf);
  const y = b.slice(pre, b.length - suf);
  const middle: DiffLine[] = [];
  if (x.length * y.length > ALIGN_CELLS) {
    middle.push(...x.map((text) => ({ kind: 'removed' as const, text })), ...y.map((text) => ({ kind: 'added' as const, text })));
  } else {
    const lcs: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) lcs[i]![j] = x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push({ kind: 'same', text: x[i]! });
        i++;
        j++;
      } else if (i < x.length && (j === y.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) middle.push({ kind: 'removed', text: x[i++]! });
      else middle.push({ kind: 'added', text: y[j++]! });
    }
  }
  const all: DiffLine[] = [...a.slice(0, pre).map((text) => ({ kind: 'same' as const, text })), ...middle, ...a.slice(a.length - suf).map((text) => ({ kind: 'same' as const, text }))];
  // Keep changed lines and CONTEXT lines around them; collapse the rest into gaps.
  const keep = all.map((l) => l.kind !== 'same');
  const near = all.map((_, k) => {
    for (let d = -CONTEXT; d <= CONTEXT; d++) if (keep[k + d]) return true;
    return false;
  });
  const out: DiffLine[] = [];
  for (let k = 0; k < all.length; k++) {
    if (near[k]) out.push(all[k]!);
    else if (out[out.length - 1]?.kind !== 'gap') out.push({ kind: 'gap', text: '…' });
  }
  return out;
}

export const changedLines = (lines: readonly DiffLine[]) => lines.filter((l) => l.kind === 'removed' || l.kind === 'added').length;
