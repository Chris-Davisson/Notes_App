import { describe, expect, it } from 'vitest';
import { fileKindOf } from '.';

describe('fileKindOf', () => {
  it('names a file by its extension, case-insensitively, defaulting to text', () => {
    expect(fileKindOf('a/b/Note.MD')).toBe('note');
    expect(fileKindOf('board.canvas')).toBe('board');
    expect(fileKindOf('page.htm')).toBe('html');
    expect(fileKindOf('pic.SVG')).toBe('image');
    expect(fileKindOf('clip.webm')).toBe('video');
    expect(fileKindOf('song.flac')).toBe('audio');
    expect(fileKindOf('data.csv')).toBe('csv');
    expect(fileKindOf('doc.pdf')).toBe('pdf');
    expect(fileKindOf('app.ts')).toBe('text');
    expect(fileKindOf('Makefile')).toBe('text');
    expect(fileKindOf('.gitignore')).toBe('text');
    expect(fileKindOf('dir.v2/readme')).toBe('text');
  });
});
