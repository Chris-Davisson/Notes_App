import { expect, it } from 'vitest';
import { fileLabel, isHiddenPath } from './display';

it('hides dotfiles and descendants of dot folders at any depth', () => {
  expect(['.env', '.config/settings', 'notes/.cache/a', 'notes/.file'].every(isHiddenPath)).toBe(true);
  expect(isHiddenPath('notes.v2/file.txt')).toBe(false);
});

it('keeps the original case and splits only the last extension', () => {
  expect(fileLabel('a.b.TXT', 'inline')).toEqual({ label: 'a.b.TXT', tag: null });
  expect(fileLabel('a.b.TXT', 'tag')).toEqual({ label: 'a.b', tag: 'TXT' });
  expect(fileLabel('.env.local', 'hidden')).toEqual({ label: '.env', tag: null });
  for (const name of ['.env', 'LICENSE', 'end.']) expect(fileLabel(name, 'tag')).toEqual({ label: name, tag: null });
});
