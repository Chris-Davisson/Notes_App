import { describe, expect, it } from 'vitest';
import { fileKindOf, isCanvasPath } from '.';

describe('fileKindOf', () => {
  it('names a file by its extension, case-insensitively, defaulting to text', () => {
    expect(fileKindOf('a/b/Note.MD')).toBe('note');
    expect(fileKindOf('board.canvas')).toBe('board');
    expect(fileKindOf('Lecture 1.page')).toBe('page');
    expect(fileKindOf('Sprint.kanban')).toBe('kanban');
    expect(isCanvasPath('board.canvas')).toBe(true);
    expect(isCanvasPath('Lecture 1.page')).toBe(true);
    expect(isCanvasPath('Sprint.kanban')).toBe(false);
    expect(isCanvasPath('note.md')).toBe(false);
    expect(fileKindOf('page.htm')).toBe('html');
    expect(fileKindOf('pic.SVG')).toBe('image');
    expect(fileKindOf('clip.webm')).toBe('video');
    expect(fileKindOf('song.flac')).toBe('audio');
    expect(fileKindOf('data.csv')).toBe('csv');
    expect(fileKindOf('data.tsv')).toBe('csv');
    expect(fileKindOf('stream.jsonl')).toBe('csv');
    expect(fileKindOf('doc.pdf')).toBe('pdf');
    expect(fileKindOf('bundle.zip')).toBe('archive');
    expect(fileKindOf('paper.docx')).toBe('office');
    expect(fileKindOf('sheet.xlsx')).toBe('office');
    expect(fileKindOf('local.sqlite')).toBe('sqlite');
    expect(fileKindOf('gear.stl')).toBe('model3d');
    expect(fileKindOf('lab.ipynb')).toBe('notebook');
    expect(fileKindOf('arch.mermaid')).toBe('diagram');
    expect(fileKindOf('core.wasm')).toBe('wasm');
    expect(fileKindOf('inter.woff2')).toBe('font');
    expect(fileKindOf('map.geojson')).toBe('data');
    expect(fileKindOf('app.ts')).toBe('text');
    expect(fileKindOf('Makefile')).toBe('text');
    expect(fileKindOf('.gitignore')).toBe('text');
    expect(fileKindOf('dir.v2/readme')).toBe('text');
  });
});
