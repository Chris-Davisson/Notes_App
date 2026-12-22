import { describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { addImage, addNote, removeCover, removeImage, removeNote } from './margin';

it('removes only the requested occurrence until the last use of a shared footnote', () => {
  const source = 'A[^x]\n\nB[^x]\n\n[^x]: Source\n\nCode `[^x]`';
  const next = removeNote(source, 'x', { start: 0, end: 5 });
  expect(next).toBe(source.replace('A[^x]', 'A'));
  expect(removeNote(next, 'x', { start: 3, end: 8 })).toBe('A\n\nB\n\nCode `[^x]`');
});

it('inserts numbered notes with unused IDs and preserves CRLF', () => {
  expect(addNote('A\r\n\r\nB[^1]\r\n\r\n[^1]: old', 1, 'new')).toBe('A[^2]\r\n\r\nB[^1]\r\n\r\n[^1]: old\r\n\r\n[^2]: new\r\n');
});

it('places an image above its anchor and removes its own separator', () => {
  const s = addImage('Text', 0, 'Notes/A.md' as WsPath, 'Art/High peak.png' as WsPath, 'Peak');
  expect(s).toBe('![Peak](../Art/High%20peak.png)\n\nText');
  expect(removeImage(s, 0, s.indexOf('\n'))).toBe('Text');
});

it('removes only the cover property, retaining the picture in the body', () => {
  expect(removeCover('---\ncover: a.png\ntitle: Peak\n---\n![[a.png]]')).toBe('---\ntitle: Peak\n---\n![[a.png]]');
});

it('removes both references in the selected block and keeps the other paragraph intact', () => {
  const source = '\uFEFF🌊[^a] and [^a]\r\n\r\nB[^a]\r\n\r\n[^a]: Shared';
  expect(removeNote(source, 'a', { start: 1, end: source.indexOf('\r') })).toBe(source.replace('🌊[^a] and [^a]', '🌊 and '));
});

it('targets the active cover property without deleting an unrelated TOML table entry', () => {
  const file = '+++\r\nimage = ""\r\n  cover = "a.png"\r\n[details]\r\ncover = "b.png"\r\n+++\r\nText';
  expect(removeCover(file)).toBe(file.replace('  cover = "a.png"\r\n', ''));
});

describe('notes cited by a removed note', () => {
  /** Removes `a` from the first paragraph. */
  const remove = (source: string) => removeNote(source, 'a', { start: 0, end: source.search(/\r?\n/) });

  it('go with it, at any depth and in any order', () => {
    expect(remove('A[^a]\n\n[^c]: Three\n\n[^a]: One[^b]\n\n[^b]: Two[^c]\n\nEnd')).toBe('A\n\nEnd');
    expect(remove('A[^a]\r\n\r\n[^a]: One[^b]\r\n[^b]: Two\r\n\r\nEnd')).toBe('A\r\n\r\nEnd');
  });

  it('stay while the page or another note cites them', () => {
    expect(remove('A[^a]\n\nB[^b]\n\n[^a]: One[^b]\n\n[^b]: Two[^c]\n\n[^c]: Three')).toBe('A\n\nB[^b]\n\n[^b]: Two[^c]\n\n[^c]: Three');
    expect(remove('A[^a]\n\nD[^d]\n\n[^a]: One[^b]\n\n[^b]: Two\n\n[^d]: Four[^b]')).toBe('A\n\nD[^d]\n\n[^b]: Two\n\n[^d]: Four[^b]');
  });

  it('stay with a note that is still cited elsewhere', () => {
    const source = 'A[^a]\n\nB[^a]\n\n[^a]: One[^b]\n\n[^b]: Two';
    expect(remove(source)).toBe(source.replace('A[^a]', 'A'));
  });

  it('go when they only cite each other', () => {
    expect(remove('A[^a]\n\n[^a]: One[^b]\n\n[^b]: Two[^a]\n\nEnd')).toBe('A\n\nEnd');
    expect(remove('A[^a]\n\n[^a]: One[^a]\n\nEnd')).toBe('A\n\nEnd');
  });

  it('leave alone notes that nothing cited before, and what those cite', () => {
    expect(remove('A[^a]\n\n[^a]: One[^b]\n\n[^b]: Two\n\n[^draft]: Later[^b]\n\n[^a]: Duplicate')).toBe('A\n\n[^b]: Two\n\n[^draft]: Later[^b]\n\n[^a]: Duplicate');
  });

  it('go without moving the next line into a quote, list or note', () => {
    expect(remove('A[^a]\n\n> [^a]: Quoted\n\nEnd')).toBe('A\n\n> \n\nEnd');
    expect(remove('A[^a]\n\n- [^a]: Listed\n\nEnd')).toBe('A\n\n- \n\nEnd');
    expect(remove('A[^a]\n\nB[^b]\n\n[^b]: Two\n\n    [^a]: Inside\n\n[^c]: Three')).toBe('A\n\nB[^b]\n\n[^b]: Two\n\n[^c]: Three');
  });

  it('never delete a cited note written inside the removed one', () => {
    const inside = '[^a]: Outer\n\n    [^b]: Inner\n\nEnd';
    expect(remove('A[^a]\n\nB[^b]\n\n' + inside)).toBe('A\n\nB[^b]\n\n' + inside);
    expect(remove('A[^a]\n\n[^a]: Outer[^b]\n\n    [^b]: Inner\n\nEnd')).toBe('A\n\nEnd');
  });
});

it('never cuts a citation twice when its definition shares the quoted block', () => {
  const source = '> Text[^a]\n>\n> [^a]: Again[^a]\n\nKEEP THIS TEXT';
  expect(removeNote(source, 'a', { start: 0, end: source.indexOf('\n\n') })).toBe('> Text\n>\n> \n\nKEEP THIS TEXT');
});

it('keeps citations inside a different definition in the same block', () => {
  const source = '> Text[^a]\n>\n> [^b]: Other[^a]\n\nB[^b]\n\n[^a]: fact';
  expect(removeNote(source, 'a', { start: 0, end: source.indexOf('\n\n') })).toBe(source.replace('Text[^a]', 'Text'));
});

it.each(['[link][x]', '![picture][x]'])('protects the definition used by %s outside the removed note', link => {
  const source = 'A[^a]\n\nRead ' + link + '\n\n[^a]: Footnote\n\n    [x]: other.md';
  expect(removeNote(source, 'a', { start: 0, end: 5 })).toBe(source.replace('A[^a]', 'A'));
});
