import type { FormatAction } from '../../contracts/app';
import type { CanvasNode } from '../../contracts/canvas';

export interface TextEditState {
  value: string;
  start: number;
  end: number;
}

const DEFAULT_START_X = 24;
const DEFAULT_START_Y = 24;
const DEFAULT_GAP_X = 32;
const DEFAULT_GAP_Y = 24;

/* ============================================================================
 * Spatial section arrangement & reordering for `.page` files
 * ========================================================================== */

function horizontalOverlap(a: CanvasNode, b: CanvasNode): number {
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.width, b.x + b.width);
  return Math.max(0, right - left);
}

/**
 * Neatly aligns all non-group sections on a Notebook Page into clean,
 * non-overlapping columns with uniform spacing, preserving rough horizontal
 * groupings while snapping every section in a column to the same left edge.
 */
export function autoArrangePage(
  nodes: readonly CanvasNode[],
  heights: ReadonlyMap<string, number>,
  opts: { startX?: number; startY?: number; gapX?: number; gapY?: number } = {},
): Record<string, { x: number; y: number }> {
  const items = nodes.filter((n) => n.type !== 'group');
  if (items.length === 0) return {};

  const startX = opts.startX ?? DEFAULT_START_X;
  const startY = opts.startY ?? DEFAULT_START_Y;
  const gapX = opts.gapX ?? DEFAULT_GAP_X;
  const gapY = opts.gapY ?? DEFAULT_GAP_Y;

  interface Column {
    minX: number;
    maxRight: number;
    items: CanvasNode[];
  }

  // Group into columns left-to-right by horizontal overlap (>= 35% of narrower item).
  const byX = [...items].sort((a, b) => a.x - b.x || a.y - b.y);
  const columns: Column[] = [];
  for (const item of byX) {
    let best: Column | null = null;
    let bestScore = 0;
    for (const col of columns) {
      const colWidth = col.maxRight - col.minX;
      const overlap = Math.max(0, Math.min(item.x + item.width, col.maxRight) - Math.max(item.x, col.minX));
      const ratio = overlap / Math.max(1, Math.min(item.width, colWidth));
      if (ratio >= 0.35 && ratio > bestScore) {
        bestScore = ratio;
        best = col;
      }
    }
    if (best) {
      best.items.push(item);
      best.minX = Math.min(best.minX, item.x);
      best.maxRight = Math.max(best.maxRight, item.x + item.width);
    } else {
      columns.push({ minX: item.x, maxRight: item.x + item.width, items: [item] });
    }
  }

  columns.sort((a, b) => a.minX - b.minX);

  const positions: Record<string, { x: number; y: number }> = {};
  let cursorX = startX;
  for (const col of columns) {
    col.items.sort((a, b) => a.y - b.y || a.x - b.x);
    let cursorY = startY;
    let maxWidth = 0;
    for (const item of col.items) {
      const nextX = Math.round(cursorX);
      const nextY = Math.round(cursorY);
      if (item.x !== nextX || item.y !== nextY) {
        positions[item.id] = { x: nextX, y: nextY };
      }
      const h = heights.get(item.id) ?? item.height;
      cursorY += h + gapY;
      if (item.width > maxWidth) maxWidth = item.width;
    }
    cursorX += maxWidth + gapX;
  }

  return positions;
}

/**
 * Swaps a focused section vertically with the section directly above (`up`) or
 * below (`down`) it, adjusting the lower section's `y` using actual measured
 * heights so sections of different heights never overlap after swapping.
 */
export function swapSectionVertical(
  nodes: readonly CanvasNode[],
  heights: ReadonlyMap<string, number>,
  targetId: string,
  direction: 'up' | 'down',
  gapY = DEFAULT_GAP_Y,
): Record<string, { x: number; y: number }> | null {
  const items = nodes.filter((n) => n.type !== 'group');
  const target = items.find((n) => n.id === targetId);
  if (!target) return null;

  const others = items.filter((n) => n.id !== targetId);
  const inDir = others.filter((n) => (direction === 'up' ? n.y < target.y : n.y > target.y));
  if (inDir.length === 0) return null;

  // Prefer neighbors in the same horizontal column (overlapping x span).
  const sameCol = inDir.filter((n) => horizontalOverlap(target, n) > 0);
  const pool = sameCol.length > 0 ? sameCol : inDir;

  const neighbor = pool.reduce((best, cand) => {
    const bestDist = Math.abs(best.y - target.y);
    const candDist = Math.abs(cand.y - target.y);
    if (candDist !== bestDist) return candDist < bestDist ? cand : best;
    return Math.abs(cand.x - target.x) < Math.abs(best.x - target.x) ? cand : best;
  });

  const upper = direction === 'up' ? target : neighbor;
  const lower = direction === 'up' ? neighbor : target;
  const topY = Math.min(target.y, neighbor.y);
  const upperHeight = heights.get(upper.id) ?? upper.height;

  return {
    [upper.id]: { x: upper.x, y: Math.round(topY) },
    [lower.id]: { x: lower.x, y: Math.round(topY + upperHeight + gapY) },
  };
}

/** Swaps a focused section horizontally with the closest neighbor column to its left or right. */
export function swapSectionHorizontal(
  nodes: readonly CanvasNode[],
  targetId: string,
  direction: 'left' | 'right',
): Record<string, { x: number; y: number }> | null {
  const items = nodes.filter((n) => n.type !== 'group');
  const target = items.find((n) => n.id === targetId);
  if (!target) return null;

  const inDir = items.filter((n) => n.id !== targetId && (direction === 'left' ? n.x < target.x : n.x > target.x));
  if (inDir.length === 0) return null;

  const neighbor = inDir.reduce((best, cand) => {
    const bestDist = Math.abs(best.x - target.x);
    const candDist = Math.abs(cand.x - target.x);
    if (candDist !== bestDist) return candDist < bestDist ? cand : best;
    return Math.abs(cand.y - target.y) < Math.abs(best.y - target.y) ? cand : best;
  });

  return {
    [target.id]: { x: neighbor.x, y: target.y },
    [neighbor.id]: { x: target.x, y: neighbor.y },
  };
}

/* ============================================================================
 * VS Code-style keyboard text editing for plain-text Notebook Page cells
 * ========================================================================== */

function lineBounds(value: string, pos: number): { lineStart: number; lineEnd: number } {
  const lineStart = value.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
  const nl = value.indexOf('\n', pos);
  const lineEnd = nl === -1 ? value.length : nl;
  return { lineStart, lineEnd };
}

function selectedLineBlock(value: string, start: number, end: number): { blockStart: number; blockEnd: number } {
  const { lineStart: blockStart } = lineBounds(value, start);
  // If selection ends at column 0 of a subsequent line, exclude that trailing line (VS Code behavior).
  const effEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const { lineEnd: blockEnd } = lineBounds(value, effEnd);
  return { blockStart, blockEnd };
}

function leadingIndent(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? '';
}

/** VS Code `Ctrl+Enter` / `Cmd+Enter`: insert blank line below without taking characters to the right. */
export function insertLineBelow(state: TextEditState): TextEditState {
  const { value, end } = state;
  const { lineStart, lineEnd } = lineBounds(value, end);
  const indent = leadingIndent(value.slice(lineStart, lineEnd));
  const next = `${value.slice(0, lineEnd)}\n${indent}${value.slice(lineEnd)}`;
  const caret = lineEnd + 1 + indent.length;
  return { value: next, start: caret, end: caret };
}

/** VS Code `Ctrl+Shift+Enter` / `Cmd+Shift+Enter`: insert blank line above without splitting current line. */
export function insertLineAbove(state: TextEditState): TextEditState {
  const { value, start } = state;
  const { lineStart, lineEnd } = lineBounds(value, start);
  const indent = leadingIndent(value.slice(lineStart, lineEnd));
  const next = `${value.slice(0, lineStart)}${indent}\n${value.slice(lineStart)}`;
  const caret = lineStart + indent.length;
  return { value: next, start: caret, end: caret };
}

/** VS Code `Alt+Up` / `Alt+Down`: move current line(s) up or down. */
export function moveLines(state: TextEditState, direction: 'up' | 'down'): TextEditState {
  const { value, start, end } = state;
  const { blockStart, blockEnd } = selectedLineBlock(value, start, end);
  const block = value.slice(blockStart, blockEnd);

  if (direction === 'up') {
    if (blockStart === 0) return state;
    const prevEnd = blockStart - 1;
    const prevStart = value.lastIndexOf('\n', Math.max(0, prevEnd - 1)) + 1;
    const prevLine = value.slice(prevStart, prevEnd);
    const next = `${value.slice(0, prevStart)}${block}\n${prevLine}${value.slice(blockEnd)}`;
    const delta = -(prevLine.length + 1);
    return { value: next, start: start + delta, end: end + delta };
  }

  if (blockEnd >= value.length) return state;
  const nextStart = blockEnd + 1;
  const nextNl = value.indexOf('\n', nextStart);
  const nextEnd = nextNl === -1 ? value.length : nextNl;
  const nextLine = value.slice(nextStart, nextEnd);
  const next = `${value.slice(0, blockStart)}${nextLine}\n${block}${value.slice(nextEnd)}`;
  const delta = nextLine.length + 1;
  return { value: next, start: start + delta, end: end + delta };
}

/** VS Code `Alt+Shift+Up` / `Alt+Shift+Down`: duplicate current line(s) above or below. */
export function duplicateLines(state: TextEditState, direction: 'up' | 'down'): TextEditState {
  const { value, start, end } = state;
  const { blockStart, blockEnd } = selectedLineBlock(value, start, end);
  const block = value.slice(blockStart, blockEnd);
  const next = `${value.slice(0, blockEnd)}\n${block}${value.slice(blockEnd)}`;
  if (direction === 'up') return { value: next, start, end };
  const delta = block.length + 1;
  return { value: next, start: start + delta, end: end + delta };
}

/** VS Code `Ctrl+Shift+K` / `Cmd+Shift+K`: delete current line(s). */
export function deleteLines(state: TextEditState): TextEditState {
  const { value, start, end } = state;
  const { blockStart, blockEnd } = selectedLineBlock(value, start, end);
  let delStart = blockStart;
  let delEnd = blockEnd;
  if (blockEnd < value.length) {
    delEnd = blockEnd + 1; // remove trailing newline
  } else if (blockStart > 0) {
    delStart = blockStart - 1; // last line: remove preceding newline
  }
  const next = value.slice(0, delStart) + value.slice(delEnd);
  const caret = Math.min(blockStart, next.length);
  return { value: next, start: caret, end: caret };
}

/** VS Code `Ctrl+L` / `Cmd+L`: select current line (or extend selection to include the next line). */
export function selectCurrentLine(state: TextEditState): TextEditState {
  const { value, start, end } = state;
  const { lineStart } = lineBounds(value, start);
  const targetPos = end > start && value[end - 1] === '\n' ? end : end;
  const { lineEnd } = lineBounds(value, targetPos);
  const nextEnd = lineEnd < value.length ? lineEnd + 1 : lineEnd;
  return { value, start: lineStart, end: nextEnd };
}

/** VS Code `Tab` / `Shift+Tab`: indent or outdent lines by two spaces. */
export function indentLines(state: TextEditState, outdent: boolean): TextEditState {
  const { value, start, end } = state;
  if (!outdent && start === end) {
    const next = `${value.slice(0, start)}  ${value.slice(end)}`;
    return { value: next, start: start + 2, end: start + 2 };
  }
  const { blockStart, blockEnd } = selectedLineBlock(value, start, end);
  const lines = value.slice(blockStart, blockEnd).split('\n');
  let firstDelta = 0;
  let totalDelta = 0;
  const updated = lines.map((line, i) => {
    if (!outdent) {
      if (i === 0) firstDelta = 2;
      totalDelta += 2;
      return `  ${line}`;
    }
    const rm = line.startsWith('  ') ? 2 : line.startsWith('\t') || line.startsWith(' ') ? 1 : 0;
    if (i === 0) firstDelta = -rm;
    totalDelta -= rm;
    return line.slice(rm);
  });
  const next = value.slice(0, blockStart) + updated.join('\n') + value.slice(blockEnd);
  return {
    value: next,
    start: Math.max(blockStart, start + firstDelta),
    end: Math.max(blockStart, end + totalDelta),
  };
}

function toggleInlineWrap(state: TextEditState, marker: string): TextEditState {
  const { value, start, end } = state;
  const n = marker.length;
  const before = value.slice(Math.max(0, start - n), start);
  const after = value.slice(end, end + n);
  if (start >= n && before === marker && after === marker) {
    const next = value.slice(0, start - n) + value.slice(start, end) + value.slice(end + n);
    return { value: next, start: start - n, end: end - n };
  }
  const selected = value.slice(start, end);
  if (selected.length >= 2 * n && selected.startsWith(marker) && selected.endsWith(marker)) {
    const next = value.slice(0, start) + selected.slice(n, -n) + value.slice(end);
    return { value: next, start, end: end - 2 * n };
  }
  const next = `${value.slice(0, start)}${marker}${selected}${marker}${value.slice(end)}`;
  return { value: next, start: start + n, end: end + n };
}

function transformLines(state: TextEditState, mapLine: (line: string, index: number, all: string[]) => string): TextEditState {
  const { value, start, end } = state;
  const { blockStart, blockEnd } = selectedLineBlock(value, start, end);
  const lines = value.slice(blockStart, blockEnd).split('\n');
  const nextLines = lines.map((line, i) => mapLine(line, i, lines));
  const joined = nextLines.join('\n');
  const next = value.slice(0, blockStart) + joined + value.slice(blockEnd);
  const delta = joined.length - (blockEnd - blockStart);
  return { value: next, start: start === end ? Math.max(blockStart, end + delta) : blockStart, end: Math.max(blockStart, end + delta) };
}

/** Applies a Markdown formatting action (from shortcuts or the native right-click Format menu) to plain text. */
export function applyTextareaFormat(state: TextEditState, action: FormatAction): TextEditState {
  switch (action) {
    case 'bold':
      return toggleInlineWrap(state, '**');
    case 'italic':
      return toggleInlineWrap(state, '*');
    case 'strike':
      return toggleInlineWrap(state, '~~');
    case 'code':
      return toggleInlineWrap(state, '`');
    case 'h1':
    case 'h2':
    case 'h3':
    case 'paragraph': {
      const prefix = action === 'paragraph' ? '' : `${'#'.repeat(Number(action[1]))} `;
      return transformLines(state, (line) => line.replace(/^\s*#{1,6}[ \t]+/, '').replace(/^/, prefix));
    }
    case 'bullet':
      return transformLines(state, (line, _i, all) => {
        const allMatch = all.every((l) => /^\s*[-*+][ \t]+/.test(l));
        return allMatch ? line.replace(/^(\s*)[-*+][ \t]+/, '$1') : line.replace(/^(\s*)(?:[-*+][ \t]+|\d+\.[ \t]+|\[[ xX]\][ \t]+)?/, '$1- ');
      });
    case 'ordered':
      return transformLines(state, (line, i, all) => {
        const allMatch = all.every((l) => /^\s*\d+\.[ \t]+/.test(l));
        return allMatch ? line.replace(/^(\s*)\d+\.[ \t]+/, '$1') : line.replace(/^(\s*)(?:[-*+][ \t]+|\d+\.[ \t]+)?/, `$1${i + 1}. `);
      });
    case 'check':
      return transformLines(state, (line, _i, all) => {
        const allMatch = all.every((l) => /^\s*[-*+][ \t]+\[[ xX]\][ \t]+/.test(l));
        return allMatch ? line.replace(/^(\s*)[-*+][ \t]+\[[ xX]\][ \t]+/, '$1') : line.replace(/^(\s*)(?:[-*+][ \t]+|\d+\.[ \t]+)?/, '$1- [ ] ');
      });
    case 'quote':
      return transformLines(state, (line, _i, all) => {
        const allMatch = all.every((l) => /^\s*>[ \t]?/.test(l));
        return allMatch ? line.replace(/^(\s*)>[ \t]?/, '$1') : line.replace(/^(\s*)/, '$1> ');
      });
  }
}

/**
 * Toggles the Nth GFM task-list checkbox (`- [ ]` <-> `- [x]`) in Markdown text
 * while skipping fenced code blocks and preserving original line endings.
 */
export function toggleMarkdownTask(text: string, taskIndex: number): string {
  if (taskIndex < 0) return text;
  let seen = 0;
  let fenceChar: string | null = null;
  let fenceLen = 0;
  let offset = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const fence = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const marker = fence[1]!;
      if (!fenceChar) {
        fenceChar = marker[0]!;
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^[ \t]*$/.test(line.slice(fence[0].length))) {
        fenceChar = null;
        fenceLen = 0;
      }
    } else if (!fenceChar) {
      const m = /^([ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])[ \t]+\[)([ xX])(\](?:[ \t]|$))/.exec(line);
      if (m) {
        if (seen === taskIndex) {
          const checkPos = offset + m[1]!.length;
          const nextChar = m[2] === ' ' ? 'x' : ' ';
          return text.slice(0, checkPos) + nextChar + text.slice(checkPos + 1);
        }
        seen++;
      }
    }
    offset += rawLine.length + 1;
  }
  return text;
}
