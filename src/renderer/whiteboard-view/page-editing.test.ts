import { describe, expect, it } from 'vitest';
import type { CanvasNode } from '../../contracts/canvas';
import {
  applyTextareaFormat,
  autoArrangePage,
  deleteLines,
  duplicateLines,
  indentLines,
  insertLineAbove,
  insertLineBelow,
  moveLines,
  selectCurrentLine,
  swapSectionHorizontal,
  swapSectionVertical,
  toggleMarkdownTask,
} from './page-editing';

const textNode = (id: string, x: number, y: number, width = 380, height = 80): CanvasNode => ({
  id,
  type: 'text',
  x,
  y,
  width,
  height,
  text: id,
});

describe('page spatial layout & reordering', () => {
  it('auto-arranges messy sections into neat non-overlapping aligned columns', () => {
    const nodes: CanvasNode[] = [
      textNode('a2', 42, 220, 380, 90),
      textNode('a1', 15, 10, 380, 120),
      textNode('b1', 460, 80, 360, 100),
      textNode('b2', 490, 200, 360, 80),
    ];
    const heights = new Map([
      ['a1', 120],
      ['a2', 90],
      ['b1', 100],
      ['b2', 80],
    ]);
    const pos = autoArrangePage(nodes, heights);
    expect(pos.a1).toEqual({ x: 24, y: 24 });
    expect(pos.a2).toEqual({ x: 24, y: 168 }); // 24 + 120 + 24
    expect(pos.b1).toEqual({ x: 436, y: 24 }); // 24 + 380 + 32
    expect(pos.b2).toEqual({ x: 436, y: 148 }); // 24 + 100 + 24
  });

  it('swaps sections up and down cleanly without overlapping different heights', () => {
    const nodes: CanvasNode[] = [textNode('top', 24, 24, 380, 60), textNode('bottom', 24, 108, 380, 150)];
    const heights = new Map([
      ['top', 60],
      ['bottom', 150],
    ]);
    const up = swapSectionVertical(nodes, heights, 'bottom', 'up', 24);
    expect(up).toEqual({
      bottom: { x: 24, y: 24 },
      top: { x: 24, y: 198 }, // 24 + 150 + 24
    });

    const down = swapSectionVertical(nodes, heights, 'top', 'down', 24);
    expect(down).toEqual({
      bottom: { x: 24, y: 24 },
      top: { x: 24, y: 198 },
    });
  });

  it('swaps sections horizontally across columns', () => {
    const nodes: CanvasNode[] = [textNode('left', 24, 24), textNode('right', 436, 24)];
    expect(swapSectionHorizontal(nodes, 'left', 'right')).toEqual({
      left: { x: 436, y: 24 },
      right: { x: 24, y: 24 },
    });
  });
});

describe('VS Code-style text editing helpers', () => {
  it('inserts a blank line below without taking characters to the right of the cursor', () => {
    const r = insertLineBelow({ value: '  hello world', start: 7, end: 7 });
    expect(r).toEqual({ value: '  hello world\n  ', start: 16, end: 16 });
  });

  it('inserts a blank line above without splitting the current line', () => {
    const r = insertLineAbove({ value: 'first\n  second line', start: 12, end: 12 });
    expect(r).toEqual({ value: 'first\n  \n  second line', start: 8, end: 8 });
  });

  it('moves and duplicates lines up and down', () => {
    const movedUp = moveLines({ value: 'one\ntwo\nthree', start: 5, end: 5 }, 'up');
    expect(movedUp).toEqual({ value: 'two\none\nthree', start: 1, end: 1 });

    const movedDown = moveLines({ value: 'one\ntwo\nthree', start: 1, end: 1 }, 'down');
    expect(movedDown).toEqual({ value: 'two\none\nthree', start: 5, end: 5 });

    const dup = duplicateLines({ value: 'one\ntwo', start: 1, end: 1 }, 'down');
    expect(dup).toEqual({ value: 'one\none\ntwo', start: 5, end: 5 });
  });

  it('deletes lines, selects lines, indents/outdents, and applies Markdown formatting', () => {
    expect(deleteLines({ value: 'one\ntwo\nthree', start: 5, end: 5 })).toEqual({ value: 'one\nthree', start: 4, end: 4 });
    expect(selectCurrentLine({ value: 'one\ntwo\nthree', start: 5, end: 5 })).toEqual({ value: 'one\ntwo\nthree', start: 4, end: 8 });
    expect(indentLines({ value: '  one\n  two', start: 2, end: 10 }, true)).toEqual({ value: 'one\ntwo', start: 0, end: 6 });

    expect(applyTextareaFormat({ value: 'hello', start: 0, end: 5 }, 'bold')).toEqual({ value: '**hello**', start: 2, end: 7 });
    expect(applyTextareaFormat({ value: '**hello**', start: 2, end: 7 }, 'bold')).toEqual({ value: 'hello', start: 0, end: 5 });
    expect(applyTextareaFormat({ value: 'title', start: 0, end: 5 }, 'h2').value).toBe('## title');
    expect(applyTextareaFormat({ value: 'item', start: 0, end: 4 }, 'check').value).toBe('- [ ] item');
  });

  it('changes only the selected list marker and preserves fenced code blocks and CRLF', () => {
    const md = '- [ ] first\r\n```md\r\n- [ ] code\r\n```\r\n- [x] second\r\n  - [ ] nested';
    expect(toggleMarkdownTask(md, 0)).toBe('- [x] first\r\n```md\r\n- [ ] code\r\n```\r\n- [x] second\r\n  - [ ] nested');
    expect(toggleMarkdownTask(md, md.indexOf('- [x] second'))).toBe('- [ ] first\r\n```md\r\n- [ ] code\r\n```\r\n- [ ] second\r\n  - [ ] nested');
    expect(toggleMarkdownTask(md, md.indexOf('- [ ] nested'))).toBe('- [ ] first\r\n```md\r\n- [ ] code\r\n```\r\n- [x] second\r\n  - [x] nested');
    expect(toggleMarkdownTask(md, 9)).toBe(md);
  });
});
