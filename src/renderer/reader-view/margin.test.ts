import { expect, it } from 'vitest';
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
