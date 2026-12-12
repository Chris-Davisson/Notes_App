import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FileStat, WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { renderMarkdown } from './markdown';
import { toggleMarkdownTask } from './page-editing';

const html = (md: string) => renderToStaticMarkup(<>{renderMarkdown(md)}</>);

function files(paths: string[]): WhiteboardFiles {
  const stats = new Map(paths.map((p) => [p, { path: p as WsPath, kind: 'file', size: 1, mtimeMs: 7 } as FileStat]));
  return { stat: (p) => stats.get(p), subscribe: () => () => {}, files: () => paths as WsPath[] };
}

describe('card Markdown', () => {
  it('shows formatting, not markup, in the rich editor markup', () => {
    expect(html('# Title\nSome **bold** and *em* and `code`.')).toBe('<h1>Title</h1><p>Some <strong>bold</strong> and <em>em</em> and <code>code</code>.</p>');
    expect(html('- [x] done\n- [ ] todo')).toBe(
      '<ul><li class="rich-task" data-checked="true"><input type="checkbox" class="rich-task__box" readOnly="" tabindex="-1" checked=""/><div class="rich-task__body"><p>done</p></div></li>' +
        '<li class="rich-task" data-checked="false"><input type="checkbox" class="rich-task__box" readOnly="" tabindex="-1"/><div class="rich-task__body"><p>todo</p></div></li></ul>',
    );
    expect(html('> [!warning] Careful\n> body')).toBe('<div class="rich-callout rich-callout--warning" data-callout="warning"><div class="rich-callout__title">Careful</div><p>body</p></div>');
  });

  it('keeps links inert and never injects HTML', () => {
    expect(html('[a](x.md) ![pic](p.png) [[Note|alias]]')).toBe('<p><span class="rich-link">a</span> <span class="rich-image is-missing">pic</span> <span class="rich-wikilink">alias</span></p>');
    expect(html('<script>alert(1)</script>')).toBe('<code class="rich-raw-inline">&lt;script&gt;alert(1)&lt;/script&gt;</code>');
  });

  it('shows workspace images through canvas-file and marks wikilinks by how they resolve', () => {
    const ctx = { boardPath: 'notes/a.md' as WsPath, workspaceId: 'ws', files: files(['notes/img/p.png', 'one.md', 'x/dup.md', 'y/dup.md']) };
    const out = renderToStaticMarkup(<>{renderMarkdown('![pic](img/p.png) [[one]] [[dup]] [[none]]', ctx)}</>);
    expect(out).toContain('<img src="canvas-file://ws/notes/img/p.png?v=7" alt="pic" loading="lazy" draggable="false"/>');
    expect(out).toContain('<span class="rich-wikilink is-resolved">one</span>');
    expect(out).toContain('<span class="rich-wikilink is-ambiguous">dup</span>');
    expect(out).toContain('<span class="rich-wikilink is-broken">none</span>');
  });

  it('reuses the rendering of a text it has seen', () => {
    expect(renderMarkdown('same text')).toBe(renderMarkdown('same text'));
  });

  it('preserves single Enter line breaks and extra blank lines when preserveLineBreaks is enabled', () => {
    const ctx = { boardPath: 'page.page' as WsPath, workspaceId: 'ws', files: files([]), preserveLineBreaks: true };
    const single = renderToStaticMarkup(<>{renderMarkdown('line one\nline two\nline three', ctx)}</>);
    expect(single).toBe('<p>line one<br/>line two<br/>line three</p>');

    const extra = renderToStaticMarkup(<>{renderMarkdown('first\n\n\nsecond', ctx)}</>);
    expect(extra).toBe('<p>first</p><div class="nb-blank-line" aria-hidden="true"></div><p>second</p>');

    const links = renderToStaticMarkup(<>{renderMarkdown('[site](https://example.com) [[one]]', { ...ctx, files: files(['one.md']) })}</>);
    expect(links).toContain('data-href="https://example.com"');
    expect(links).toContain('data-wiki="one"');
  });
});

describe('Notebook checklist source positions', () => {
  it('renders focusable tasks pointing to the right markers despite code, quotes, nesting and CRLF', () => {
    const ctx = { boardPath: 'plan.page' as WsPath, workspaceId: 'ws', files: files([]), preserveLineBreaks: true };
    const source = [
      '    - [ ] code sample', '', '~~~', '- [ ] fenced example', '~~~', '',
      '- [ ] **First** task 📝', '  - [X] Nested task', '', '> 1. [ ] Quoted task',
    ].join('\r\n');
    const html = renderToStaticMarkup(<>{renderMarkdown(source, ctx)}</>);
    const offsets = [...html.matchAll(/data-task-start="(\d+)"/g)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(3);
    expect(html.match(/tabindex="0"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="First task 📝"');
    expect(toggleMarkdownTask(source, offsets[0]!)).toBe(source.replace('[ ] **First**', '[x] **First**'));
    expect(toggleMarkdownTask(source, offsets[1]!)).toBe(source.replace('[X] Nested', '[ ] Nested'));
    expect(toggleMarkdownTask(source, offsets[2]!)).toBe(source.replace('[ ] Quoted', '[x] Quoted'));
    expect(toggleMarkdownTask(source, Number.NaN)).toBe(source);
  });
});
