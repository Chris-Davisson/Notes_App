import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { type Look, LOOKS } from '../../contracts/view-renderers';
import { excerpt, readNote } from '../../shared/note-html/note';
import { locate } from './annotations';
import { drawNote, fill, noteSlots } from './content';
import { NoteCard } from './NoteCard';
import { templates } from './templates';

const files = {
  files: () => ['Notes/a.png' as WsPath, 'Notes/Map.md' as WsPath], subscribe: () => () => {},
  stat: (path: WsPath) => path === 'Notes/a.png' ? { path, kind: 'file' as const, size: 10, mtimeMs: 1 } : undefined,
};
const looks = Object.keys(LOOKS) as Look[];
function show(look: Look, source: string, path = 'Notes/Field.md' as WsPath) {
  const note = readNote(source, path);
  const drawn = drawNote(note, { basePath: path, workspaceId: 'test', files, links: 'click', examples: templates[look].tools.has('examples') });
  return renderToStaticMarkup(<>{fill(templates[look].layout, noteSlots(note, drawn, true))}</>);
}
describe.each(looks)('the %s look', look => {
  const { layout, slots } = templates[look];

  it('has one page in one scrolling area, with the title and text', () => {
    const page = renderToStaticMarkup(<>{fill(layout, { title: () => 'Title', body: () => 'Text' })}</>);
    expect(page.match(/class="note-scroll/g)).toHaveLength(1);
    expect(page.match(/<article/g)).toHaveLength(1);
    expect(page).toMatch(/Title.*Text/s);
    const shown = ['title', 'summary', 'cover', 'tags', 'facts', 'contents', 'body', 'notes', 'bar', 'pinned', 'backlinks'];
    expect([...slots].filter(slot => !shown.includes(slot))).toEqual([]);
  });

  it('shows every block once, in order', () => {
    const page = show(look, '# T\n\nLead.\n\n## One\n\nFirst.\n\n## Two\n\nSecond.');
    expect([...page.matchAll(/data-prose="(\d+)"/g)].map(m => Number(m[1]))).toEqual([0, 1, 2, 3, 4]);
  });

  it('renders figures, callouts, properties and tables without source editing controls', () => {
    const page = show(look, '+++\nsummary = "Trip"\n+++\n![One](a.png)\n![Two](a.png)\n\n> [!tip] Heads up\n> Bring water.\n\n<b>raw</b>\n\n| Stop |\n| - |\n| Falls |');
    for (const part of ['Trip', 'One</figcaption>', 'Two</figcaption>', 'Heads up', 'Bring water.', '&lt;b&gt;', 'Falls']) expect(page).toContain(part);
    expect(page).not.toMatch(/data-source-line|data-field-line|contenteditable|Start writing/);
  });

  it('keeps missing pictures inert, never runs HTML and names citations', () => {
    const page = show(look, '![Missing](absent.png) text\n\n<script>bad()</script>\n\nA[^x]\n\n[^x]: Note');
    expect(page).not.toMatch(/<script|absent\.png"/);
    expect(page).toContain('Missing');
    expect(page).toContain('aria-label="Side note 1"');
  });

  it('keeps links and citations in the promoted title and numbers them before the body', () => {
    const source = '# [Map](Map.md)[^a]\n\nBody[^b]\n\n[^a]: Survey[^c]\n\n[^b]: Other\n\n[^c]: Nested';
    const note = readNote(source, 'Notes/Field.md' as WsPath);
    expect(note.titleBlock?.notes).toEqual(['a', 'c']);
    expect([...note.notes.keys()]).toEqual(['a', 'b', 'c']);
    const page = show(look, source);
    expect(page).toMatch(/<h1[^>]*>.*?data-href="Map.md".*?aria-label="Side note 1".*?<\/h1>/);
    expect(page).toContain('aria-label="Side note 2"');
  });

  it('scopes HTML fragment targets to the rendered note, including wrappers and the promoted title', () => {
    const page = show(look, '<h1 id="top">Title</h1><a href="#part">Jump</a><section id="part"><h2 id="sub">Part</h2></section>', 'Field.html' as WsPath);
    expect(page).toContain('data-href="#part"');
    expect(page).toContain('data-note-anchors="[&quot;top&quot;]"');
    expect(page).toContain('data-note-anchors="[&quot;part&quot;,&quot;sub&quot;]"');
    expect(page).not.toMatch(/ id="(top|part|sub)"/);
  });

  it('shows an HTML file with the same parts, without anything that runs', () => {
    const page = show(look, '<title>Site</title><h1>River</h1><p onclick="x()">Go <a href="Map.md">on</a></p><script>bad()</script><figure><img src="a.png"><figcaption>Dawn</figcaption></figure>', 'Notes/Field.html' as WsPath);
    expect(page).toMatch(/<h1 class="note-title">River<\/h1>/);
    expect(page).toContain('data-href="Map.md"');
    expect(page).toContain('Dawn</figcaption>');
    expect(page).not.toMatch(/bad\(|onclick|note-remove|data-field=/);
  });
});

it('fills the info box with the picture and properties', () => {
  const page = show('article', '---\ncover: a.png\nfirst-seen: "[[Map]]"\nseen: [June, July]\ntags: [ocean]\naliases: Bore\n---\nText');
  expect(page).toMatch(/note-facts-cover.*Notes\/a\.png/);
  expect(page).toMatch(/<th scope="row">First seen<\/th><td><p><span class="rich-wikilink is-resolved"/);
  expect(page).toContain('<div><p>June</p></div><div><p>July</p></div>');
  expect(page).toMatch(/Also known as Bore.*ocean/s);
  expect(show('article', 'Text')).not.toMatch(/note-facts|<nav|note-ends|note-tags/);
});

it('takes the cover from a path, a rooted path or a wiki link, and leaves out others', () => {
  const cover = (value: string) => show('reader', `---\ncover: ${value}\n---\nText`).match(/note-cover.*?<\/figure>/s)?.[0];
  expect(cover('a.png')).toContain('Notes/a.png');
  expect(cover('/Notes/a.png')).toEqual(cover('a.png'));
  expect(cover('"![[a.png|From the trail]]"')).toContain('<figcaption>From the trail</figcaption>');
  expect(cover('"[[a.png|320]]"')).not.toContain('figcaption');
  expect([cover('"[[absent.png]]"'), cover('https://example.com/a.png')]).toEqual([undefined, undefined]);
});

it('keeps linked pictures linked and pictures in a sentence in the text', () => {
  const page = show('reader', 'See ![Bend](a.png) here.\n\n[![View](a.png)](Map.md)');
  expect(page).not.toContain('<figure');
  expect(page).toMatch(/data-href="Map\.md"[^>]*><span class="rich-image"/);
});

it('shows a board card as an inert wiki page', () => {
  const card = (text: string) => renderToStaticMarkup(<NoteCard path={'Notes/Field.md' as WsPath} workspaceId="w" files={files} text={text} />);
  const page = card('---\nsummary: A wave\ntype: Wave\n---\n# Bore\n\nA **bore**[^a] at [Map](Map.md).\n\n![Bird](a.png "Dawn")\n\n## One\n\n## Two\n\n[^a]: Survey');
  expect(page).toContain('data-testid="card-article"');
  for (const part of ['Bore</h1>', 'A wave', 'Wave', '<strong>bore</strong>', 'Dawn</figcaption>', 'Survey', '<span>One</span>']) expect(page).toContain(part);
  expect(page).not.toMatch(/<button|tabindex|role="link"|data-(source|field)-line|data-block="\d/i);
  expect(card('')).toContain('This note is empty.');
});

it('previews a linked note by its summary, then its first paragraph', () => {
  const path = 'A.md' as WsPath;
  expect(excerpt('---\nsummary: Short\n---\n# Title\n\nText', path)).toBe('Short');
  expect(excerpt('# Title\n\nFirst *paragraph*.\n\nSecond.', path)).toBe('First paragraph.');
  expect(excerpt('# Title\n\n:::step Install\n\nGet it.\n\n:::', path)).toBe('Get it.');
});

it('reattaches a highlight after edits only when its place is clear', () => {
  const mark = { id: 'a', offset: 4, quote: 'one', note: '' };
  expect(['one one', 'zero and one', 'two', 'one or one'].map(text => locate(text, mark))).toEqual([4, 9, -1, -1]);
  const near = { ...mark, before: 'red ', after: '.' };
  expect(['new one. red one.', 'new red one. red one.'].map(text => locate(text, near))).toEqual([13, -1]);
});

it('offers copyable examples only in Docs and keeps code inert', () => {
  const source = '```unknown\n<script>run()</script>\n```';
  const docs = show('docs', source);
  expect(docs).toContain('>Copy</button>');
  expect(docs).toContain('&lt;script&gt;run()&lt;/script&gt;');
  expect(docs).not.toContain('<script>');
  expect(show('docs', '<pre>first\n  second</pre>', 'Guide.html' as WsPath)).toContain('<code>first\n  second</code>');
  expect(show('reader', source)).not.toContain('>Copy</button>');
});

describe('Docs interactions', () => {
  it('keeps language labels separate from the selected example', () => {
    const source = ':::tabs\n```sh npm\nnpm install\n```\n```sh pnpm\npnpm install\n```\n:::';
    const docs = show('docs', source);
    expect(docs).toContain('role="tablist"');
    expect(docs).toContain('>npm</button>');
    expect(docs).toContain('>pnpm</button>');
    expect(docs).toContain('npm install');
    expect(docs).not.toContain('pnpm install');
    expect(show('print', source)).toContain('pnpm install');
  });

  it('keeps rich details, API tables and numbered steps in the document', () => {
    const source = [
      ':::details Help\n\nRead **this**.\n\n:::',
      ':::api GET /health\n\n| Key | Value |\n| --- | --- |\n| status | 200 |\n\n:::',
      ':::step Install\nGet the client.\n:::',
      ':::step Run\nStart it.\n:::',
    ].join('\n\n');
    const docs = show('docs', source);
    expect(docs).toContain('<strong>this</strong>');
    expect(docs).toContain('GET /health');
    expect(docs).toContain('<td>200</td>');
    expect(docs).toContain('<b>1</b>Install');
    expect(docs).toContain('<b>2</b>Run');
    expect(docs).not.toContain(':::');
  });

  it.each(['reader', 'article', 'print'] as const)('shows group titles and content without markers in %s', look => {
    const page = show(look, [
      'Before.', ':::tabs\n```sh npm\nnpm install\n```\n```sh pnpm\npnpm install\n```\n:::',
      ':::step Install\n\nGet **it**.\n\n:::', ':::step Run\nStart it.\n:::', ':::api GET /health\n\nReady.\n\n:::',
    ].join('\n\n'));
    for (const part of ['<strong>npm</strong>', '<strong>pnpm</strong>', 'pnpm install', '1. Install', '<strong>it</strong>', '2. Run', 'Start it.', '<code>GET /health</code>', 'Ready.']) expect(page).toContain(part);
    expect(page).not.toContain(':::');
    expect(show(look, ':::details Help\n\n## Still visible')).toContain(':::details Help');
  });

  it('does not swallow unterminated or invalid groups or parse HTML text as directives', () => {
    expect(show('docs', ':::tabs\n\nKeep this text.\n\n:::')).toContain('Keep this text.');
    expect(show('docs', ':::details Help\n\n## Still visible')).toContain(':::details Help');
    expect(show('docs', '<p>:::step Test</p><p>body</p><p>:::</p>', 'test.html' as WsPath)).not.toContain('<details');
  });

  it('gives duplicate headings distinct link targets', () => {
    const docs = show('docs', '# Guide\n\n## Get started\n\n## Get started');
    expect(docs).toContain('data-slug="get-started"');
    expect(docs).toContain('data-slug="get-started-1"');
  });
});
