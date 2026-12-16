import { EditorState, Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { moveInline, moveLine, ownsLine } from './image-drag';

const apply = (doc: string, changes: ReturnType<typeof moveLine>) => EditorState.create({ doc }).update({ changes: changes! }).state.doc.toString();

describe('moving an image', () => {
  const doc = 'One\n![a](a.png)\nTwo\nThree';
  const text = Text.of(doc.split('\n'));

  it('moves an image line between lines, to the top and to the end', () => {
    expect(apply(doc, moveLine(text, 2, 4, '\n'))).toBe('One\nTwo\n![a](a.png)\nThree');
    expect(apply(doc, moveLine(text, 2, 1, '\n'))).toBe('![a](a.png)\nOne\nTwo\nThree');
    expect(apply(doc, moveLine(text, 2, 5, '\n'))).toBe('One\nTwo\nThree\n![a](a.png)');
  });

  it('keeps an image that is its own paragraph apart from the text it lands by', () => {
    const own = '# T\n\nFirst.\n\n![a](a.png)\n\nSecond.\n\nThird.\n';
    const lines = Text.of(own.split('\n'));
    // Onto the line after "Third." and to the end: no double blank lines left behind.
    expect(apply(own, moveLine(lines, 5, 10, '\n'))).toBe('# T\n\nFirst.\n\nSecond.\n\nThird.\n\n![a](a.png)\n');
    expect(apply(own, moveLine(lines, 5, 11, '\n'))).toBe('# T\n\nFirst.\n\nSecond.\n\nThird.\n\n![a](a.png)\n');
    // Between "Second." and its blank line, and right above "First.".
    expect(apply(own, moveLine(lines, 5, 8, '\n'))).toBe('# T\n\nFirst.\n\nSecond.\n\n![a](a.png)\n\nThird.\n');
    expect(apply(own, moveLine(lines, 5, 3, '\n'))).toBe('# T\n\n![a](a.png)\n\nFirst.\n\nSecond.\n\nThird.\n');
    // Next to where it already is: no change.
    expect(moveLine(lines, 5, 4, '\n')).toBeNull();
    expect(moveLine(lines, 5, 7, '\n')).toBeNull();
    const ending = 'Para.\n\n![a](a.png)';
    expect(apply(ending, moveLine(Text.of(ending.split('\n')), 3, 1, '\n'))).toBe('![a](a.png)\n\nPara.');
  });

  it('does nothing when dropped where it already is', () => {
    expect(moveLine(text, 2, 2, '\n')).toBeNull();
    expect(moveLine(text, 2, 3, '\n')).toBeNull();
    expect(moveInline(text, { from: 4, to: 15 }, 10)).toBeNull();
  });

  it('moves an image inside text to the character dropped on', () => {
    const inline = 'See ![a](a.png) here';
    expect(apply(inline, moveInline(Text.of([inline]), { from: 4, to: 15 }, inline.length))).toBe('See  here![a](a.png)');
  });

  it('tells a line of its own from an image inside text', () => {
    expect(ownsLine(text, { from: 4, to: 15 })).toBe(true);
    expect(ownsLine(Text.of(['  ![a](a.png) ']), { from: 2, to: 13 })).toBe(true);
    expect(ownsLine(Text.of(['See ![a](a.png)']), { from: 4, to: 15 })).toBe(false);
  });
});
