import { describe, expect, it } from 'vitest';
import { preferredView } from '../../shared/file-kind/views';
import { allowedViewsFor, needsBuffer, viewLabelFor, viewRuleFor } from './rules';

describe('default view by extension (Clarification 3 + Universal Studios)', () => {
  it('uses the exact extension regardless of case and ignores incompatible modes', () => {
    expect(preferredView('notes/A.MD', { md: 'reader' })).toBe('reader');
    expect(needsBuffer('notes/A.MD', 'reader')).toBe(true);
    expect(viewLabelFor('notes/A.MD', 'reader')).toBe('Reader');
    expect(preferredView('notes/A.MD', { md: 'article' })).toBe('article');
    expect(preferredView('notes/A.mdx', { md: 'article' })).toBe('markdown');
    expect(preferredView('a.txt', { txt: 'article' })).toBe('code');
    expect(preferredView('a.canvas', { canvas: 'page' })).toBe('page');
  });

  it.each([
    ['notes/a.md', 'markdown', ['markdown', 'code', 'reader', 'article', 'docs', 'print']],
    ['a.markdown', 'markdown', ['markdown', 'code', 'reader', 'article', 'docs', 'print']],
    ['A.TXT', 'code', ['code']],
    ['letter.rtf', 'rich', ['rich', 'markdown']],
    ['site/index.html', 'web', ['web', 'code', 'reader', 'article', 'docs', 'print']],
    ['p.htm', 'web', ['web', 'code', 'reader', 'article', 'docs', 'print']],
    ['plan.canvas', 'board', ['board', 'page', 'code']],
    ['lecture.page', 'page', ['page', 'board', 'code']],
    ['sprint.kanban', 'kanban', ['kanban', 'markdown', 'code']],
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
    expect(needsBuffer('a.page', 'page')).toBe(true);
    expect(needsBuffer('a.page', 'board')).toBe(true);
    expect(needsBuffer('a.kanban', 'kanban')).toBe(true);
    expect(needsBuffer('a.md', 'kanban')).toBe(true);
    expect(needsBuffer('a.md', 'article')).toBe(true);
    expect(needsBuffer('a.csv', 'media')).toBe(true);
    expect(needsBuffer('a.ipynb', 'media')).toBe(true);
    expect(needsBuffer('a.mermaid', 'media')).toBe(true);
    expect(needsBuffer('a.json', 'media')).toBe(true);
    expect(needsBuffer('a.svg', 'media')).toBe(true);
    expect(needsBuffer('a.png', 'media')).toBe(false);
    expect(needsBuffer('a.sqlite', 'media')).toBe(false);
    expect(needsBuffer('a.zip', 'media')).toBe(false);
    expect(needsBuffer('a.html', 'web')).toBe(true);
    expect(needsBuffer('a.HTM', 'web')).toBe(true);
  });

  it('offers Kanban on .md only when Obsidian kanban-plugin frontmatter is present', () => {
    expect(allowedViewsFor('notes/a.md', '# Regular note\n\n- item\n')).toEqual(['markdown', 'code', 'reader', 'article', 'docs', 'print']);
    expect(allowedViewsFor('notes/board.md', '---\nkanban-plugin: board\n---\n\n## Todo\n')).toEqual(['kanban', 'markdown', 'code']);
    expect(allowedViewsFor('notes/a.md', '# Regular note', 'kanban')).toEqual(['kanban', 'markdown', 'code']);
    expect(allowedViewsFor('notes/plain.txt', '---\nkanban-plugin: board\n---\n')).toEqual(['code']);
    expect(allowedViewsFor('boards/sprint.kanban', '')).toEqual(['kanban', 'markdown', 'code']);
  });

  it('labels raw view as Text for notes and Code elsewhere', () => {
    expect(viewLabelFor('notes/a.md', 'markdown')).toBe('Markdown');
    expect(viewLabelFor('notes/a.md', 'code')).toBe('Text');
    expect(viewLabelFor('notes/a.md', 'article')).toBe('Wiki');
    expect(viewLabelFor('a.markdown', 'code')).toBe('Text');
    expect(viewLabelFor('site/index.html', 'code')).toBe('Code');
    expect(viewLabelFor('plan.canvas', 'code')).toBe('Code');
  });
});
