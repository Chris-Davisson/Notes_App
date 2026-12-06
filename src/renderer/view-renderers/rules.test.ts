import { describe, expect, it } from 'vitest';
import { needsBuffer, viewRuleFor } from './rules';

describe('default view by extension (Clarification 3 + Universal Studios)', () => {
  it.each([
    ['notes/a.md', 'rich', ['rich', 'markdown', 'code']],
    ['a.markdown', 'rich', ['rich', 'markdown', 'code']],
    ['A.TXT', 'markdown', ['markdown', 'rich', 'code']],
    ['letter.rtf', 'rich', ['rich', 'markdown']],
    ['site/index.html', 'web', ['web', 'code']],
    ['p.htm', 'web', ['web', 'code']],
    ['plan.canvas', 'board', ['board', 'code']],
    ['data.csv', 'media', ['media', 'code']],
    ['table.tsv', 'media', ['media', 'code']],
    ['events.jsonl', 'media', ['media', 'code']],
    ['analysis.ipynb', 'media', ['media', 'code']],
    ['flow.mermaid', 'media', ['media', 'code']],
    ['sketch.excalidraw', 'media', ['media', 'code']],
    ['world.geojson', 'media', ['media', 'code']],
    ['icon.svg', 'media', ['media', 'code']],
    ['mesh.obj', 'media', ['media', 'code']],
    ['part.stl', 'media', ['media']],
    ['pic.png', 'media', ['media']],
    ['clip.mp4', 'media', ['media']],
    ['song.mp3', 'media', ['media']],
    ['doc.pdf', 'media', ['media']],
    ['app.zip', 'media', ['media']],
    ['report.docx', 'rich', ['rich', 'markdown', 'media']],
    ['finance.xlsx', 'media', ['media']],
    ['deck.pptx', 'media', ['media']],
    ['book.epub', 'media', ['media']],
    ['store.sqlite', 'media', ['media']],
    ['font.woff2', 'media', ['media']],
    ['module.wasm', 'media', ['media']],
    ['src/app.ts', 'code', ['code']],
    ['style.css', 'code', ['code']],
    ['data.json', 'code', ['code', 'media']],
    ['Makefile', 'code', ['code']],
  ])('%s opens in %s', (path, view, allowed) => {
    expect(viewRuleFor(path)).toEqual({ default: view, allowed });
  });

  it('holds a buffer only for views that read text', () => {
    expect(needsBuffer('a.md', 'rich')).toBe(true);
    expect(needsBuffer('a.md', 'markdown')).toBe(true);
    expect(needsBuffer('a.canvas', 'board')).toBe(true);
    expect(needsBuffer('a.csv', 'media')).toBe(true);
    expect(needsBuffer('a.ipynb', 'media')).toBe(true);
    expect(needsBuffer('a.mermaid', 'media')).toBe(true);
    expect(needsBuffer('a.json', 'media')).toBe(true);
    expect(needsBuffer('a.svg', 'media')).toBe(true);
    expect(needsBuffer('a.png', 'media')).toBe(false);
    expect(needsBuffer('a.sqlite', 'media')).toBe(false);
    expect(needsBuffer('a.zip', 'media')).toBe(false);
    expect(needsBuffer('a.html', 'web')).toBe(false);
  });
});
