import { describe, expect, it } from 'vitest';
import { needsBuffer, viewRuleFor } from './rules';

describe('default view by extension (Clarification 3)', () => {
  it.each([
    ['notes/a.md', 'markdown', ['markdown', 'code', 'rich']],
    ['a.markdown', 'markdown', ['markdown', 'code', 'rich']],
    ['A.TXT', 'markdown', ['markdown', 'code']],
    ['site/index.html', 'web', ['web', 'code']],
    ['p.htm', 'web', ['web', 'code']],
    ['plan.canvas', 'board', ['board', 'code']],
    ['data.csv', 'media', ['media', 'code']],
    ['icon.svg', 'media', ['media', 'code']],
    ['pic.png', 'media', ['media']],
    ['clip.mp4', 'media', ['media']],
    ['song.mp3', 'media', ['media']],
    ['doc.pdf', 'media', ['media']],
    ['app.zip', 'media', ['media']],
    ['src/app.ts', 'code', ['code']],
    ['style.css', 'code', ['code']],
    ['data.json', 'code', ['code']],
    ['Makefile', 'code', ['code']],
  ])('%s opens in %s', (path, view, allowed) => {
    expect(viewRuleFor(path)).toEqual({ default: view, allowed });
  });

  it('holds a buffer only for views that read text', () => {
    expect(needsBuffer('a.md', 'rich')).toBe(true);
    expect(needsBuffer('a.md', 'markdown')).toBe(true);
    expect(needsBuffer('a.canvas', 'board')).toBe(true);
    expect(needsBuffer('a.csv', 'media')).toBe(true);
    expect(needsBuffer('a.png', 'media')).toBe(false);
    expect(needsBuffer('a.html', 'web')).toBe(false);
  });
});
