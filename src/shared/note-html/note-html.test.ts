import { describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { readNote } from './note';
import { elements, type Html } from './tree';

const markdown = (source: string, path = 'Notes/Field.md') => readNote(source, path as WsPath);
const web = (source: string) => readNote(source, 'Notes/Field.html' as WsPath);
const show = (node: Html): string => typeof node === 'string' ? node.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  : '<' + node.tag + Object.entries(node.attrs).map(([k, v]) => ` ${k}="${v}"`).join('') + '>' + node.children.map(show).join('') + '</' + node.tag + '>';
const body = (note: ReturnType<typeof readNote>) => note.blocks.map(b => show(b.node));

describe('Markdown', () => {
  it('becomes plain semantic HTML', () => {
    expect(body(markdown('Text\n\nSome **bold** [link](a.md) and [[Note|alias]].\n\n- [x] done\n\n| a |\n| - |\n| b |\n\n> [!tip] Heads up\n> Bring water.'))).toEqual([
      '<p>Text</p>',
      '<p>Some <strong>bold</strong> <a href="a.md">link</a> and <a data-wiki="Note">alias</a>.</p>',
      '<ul><li data-checked="true"><p>done</p></li></ul>',
      '<table><thead><tr><th scope="col">a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>',
      '<aside data-callout="tip"><header>Heads up</header><p>Bring water.</p></aside>',
    ]);
  });

  it('shows HTML inside it as text', () => {
    expect(body(markdown('<script>bad()</script>'))).toEqual(['<code data-raw="">&lt;script>bad()&lt;/script></code>']);
  });

  it.each([
    ['---\ntitle: River\ndescription: Trip\n---', 'Field log', ['Field log'], 2],
    ['+++\ntitle = "River"\nsummary = "Trip"\n+++', 'Field log', ['Field log'], 2],
    ['---\ntitle: River\nsummary: Trip\n---', '**RIVER**', [], 2],
  ] as const)('takes its title from %s over %s', (prefix, h1, sections, line) => {
    const note = markdown(prefix + '\n# ' + h1 + '\n\nText.');
    expect(note).toMatchObject({ title: 'River', titleLine: line, head: { summary: 'Trip' } });
    expect(note.sections.map(s => s.title)).toEqual(sections);
  });

  it('promotes a leading heading, then falls back to the filename', () => {
    expect(markdown('---\nsummary: A\n---\n# **River** [[Tides|run]]\n\n## Start')).toMatchObject({ title: 'River run', titleLine: 4, sections: [{ title: 'Start', depth: 2, block: 0 }] });
    expect(markdown('Text')).toMatchObject({ title: 'Field', titleLine: 1 });
    expect(markdown('').title).toBe('Field');
  });

  it('lists only top-level headings through level three', () => {
    const note = markdown('[m]: a.png\n\n# Trip\n\n> ## Quoted\n\n## Stop\n\n#### Deep\n\n## Stop');
    expect(note.title).toBe('Trip');
    expect(note.sections.map(s => [s.title, s.block])).toEqual([['Stop', 1], ['Stop', 3]]);
  });

  it('numbers notes by first use and follows nested and circular ones', () => {
    const note = markdown('A[^x] twice[^x]\n\nB[^z]\n\n[^x]: Outer[^y]\n\n[^y]: Back[^x]\n\n[^y]: Duplicate\n\n[^z]: Later');
    expect([...note.notes].map(([id, n]) => [id, n.number])).toEqual([['x', 1], ['z', 2], ['y', 3]]);
    expect(note.blocks.map(b => b.notes)).toEqual([['x', 'y'], ['z']]);
    expect(body(note)[0]?.match(/data-cite="x"/g)).toHaveLength(2);
    expect(note.notes.get('y')!.body.map(show).join('')).toContain('Back');
  });

  it('makes figures of standalone images, captioned by title, alt text or alias', () => {
    const note = markdown('![Aerial](b.png "At dawn") ![[b.png|River bend]]\n\n![Valley][v]\n\n![b.png](b.png) ![[b.png|320]]\n\nSee ![A bend](b.png) here.\n\n[v]: b.png "Upstream"');
    expect(note.blocks.map(b => b.figures)).toEqual([true, true, true, false]);
    const [pair, one, bare] = body(note);
    expect(pair).toContain('alt="Aerial" title="At dawn"></img><figcaption>At dawn</figcaption>');
    expect(pair).toContain('<figcaption>River bend</figcaption>');
    expect(one).toContain('<figcaption>Upstream</figcaption>');
    expect(bare).not.toContain('figcaption');
  });

  it('separates an image on its own line from the text around it', () => {
    const note = markdown('First.\r\n![[b.png]]\r\nSecond.[^1]\r\n\r\n[^1]: Note');
    expect(note.blocks.map(b => [b.node.at?.line, b.figures, b.notes])).toEqual([[1, false, []], [2, true, []], [3, false, ['1']]]);
  });

  it('keeps full-file lines and offsets after a byte order mark, properties and CRLF', () => {
    const source = '\uFEFF+++\r\ntags = ["rain"]\r\n+++\r\n🌊 River\r\n\r\n> [!tip] Up\r\n> Water.';
    const [first, second] = markdown(source).blocks.map(b => b.node);
    expect(source.slice(first!.at!.start, first!.at!.end)).toBe('🌊 River');
    expect(elements([second!]).filter(el => el.at).map(el => [el.tag, el.at!.line])).toEqual([['aside', 6], ['p', 7]]);
  });
});

describe('HTML', () => {
  it.each(['template', 'nav', 'div hidden'])('ignores articles inside %s when choosing the root', wrapper => {
    const source = `<${wrapper}><article>Hidden</article></${wrapper.split(' ')[0]}><main>Visible</main>`;
    expect(body(web(source))).toEqual(['<p>Visible</p>']);
  });

  it('skips a hidden article itself and keeps all visible articles in order', () => {
    const note = web('<main><article hidden>Draft</article><article>One</article><article>Two</article></main>');
    expect(body(note)).toEqual(['<p>One</p>', '<p>Two</p>']);
  });

  it('still extracts a single visible article from surrounding text', () => {
    expect(body(web('<main>Intro<article hidden>Draft</article><article>Story</article>Footer</main>'))).toEqual(['<p>Story</p>']);
  });

  it.each(['<main></main><article>Story</article>', '<body><main id="app"> <script>x()</script></main><article>Story</article></body>'])('reads past an empty main area in %s', source => {
    expect(body(web(source))).toEqual(['<p>Story</p>']);
  });

  it.each([
    '<main><article></article></main><p>Story</p>',
    '<main><div id="app"></div></main><article>Story</article>',
    '<body><main><article><p>&nbsp;</p></article><p>Story</p></main></body>',
    '<body><main><h2></h2><hr><span id="start"></span></main><article>Story</article></body>',
  ])('ignores empty article and placeholder blocks in %s', source => {
    expect(body(web(source)).join('')).toContain('<p>Story</p>');
  });

  it('reads the main landmark of a documentation export without its navigation', () => {
    const note = web('<body><div role="navigation">Index</div><div role="main"><h1>API</h1><pre>run()</pre></div><footer>Next</footer></body>');
    expect(note.title).toBe('API');
    expect(body(note)).toEqual(['<pre data-language=""><code>run()</code></pre>']);
  });

  it('preserves an image-only main and both its fragment targets', () => {
    const note = web('<body><main id="gallery"><article id="photo"><img src="view.jpg"></article></main><p>Footer</p></body>');
    expect(note.blocks).toHaveLength(1);
    expect(note.blocks[0]).toMatchObject({ figures: true, node: { anchors: ['gallery', 'photo'] } });
    expect(body(note)[0]).toContain('view.jpg');
  });

  it('keeps nested articles in reading order without duplicating them', () => {
    const note = web('<main><article><h1>Essay</h1><p>Intro</p><article><p>Reply</p></article><p>End</p></article></main>');
    expect(note.title).toBe('Essay');
    expect(body(note)).toEqual(['<p>Intro</p>', '<p>Reply</p>', '<p>End</p>']);
  });

  it('reads the article and leaves out the page around it', () => {
    const note = web('<!doctype html><html><head><title>River | Site</title>\n<meta name="description" content="A &amp; B">\n</head><body><nav>Menu</nav><main><div><h1>River</h1><p>One&nbsp;two&#8212;three.</p><section><h2>Start</h2>Loose <em>words</em></section></div></main><footer>Foot</footer></body></html>');
    expect(note).toMatchObject({ title: 'River', titleLine: 3, head: { summary: 'A & B', lines: { summary: 2 } }, markdown: false });
    expect(body(note)).toEqual(['<p>One\u00a0two—three.</p>', '<h2>Start</h2>', '<p>Loose <em>words</em></p>']);
    expect(note.sections).toEqual([{ title: 'Start', depth: 2, block: 1 }]);
  });

  it('uses the page title without a heading, then the filename', () => {
    expect(web('<title>River</title><p>Text')).toMatchObject({ title: 'River', titleLine: 1 });
    expect(web('<p>Text').title).toBe('Field');
  });

  it('drops everything that could run, load or style', () => {
    const note = web('<body onload="x()"><p onclick="x()" style="color:red" class="a" id="b">Safe<script>bad()</script></p><iframe src="https://a.b"></iframe><style>p{}</style><svg onload="x()"><p>in</p></svg><form><input><button>Go</button></form><object data="x">y</object><p hidden>secret</p><img src="a.png" onerror="x()" alt="Lake"><a href="b.md" target="_blank" ping="c">Go</a>');
    expect(body(note)).toEqual(['<p>Safe</p>', '<p><img src="a.png" alt="Lake"></img><a href="b.md">Go</a></p>']);
  });

  it('repairs sloppy markup', () => {
    expect(body(web('<p>One<p>Two <b>bold</div><ul><li>a<li>b</ul><div>Only words</div><p> </p><p>Before<table><tr><td>x</table>')).join('')).toBe(
      '<p>One</p><p>Two </p><p><b>bold</b></p><ul><li>a</li><li>b</li></ul><p><b>Only words</b></p><p><b>Before</b></p><table><tr><td>x</td></tr></table>');
  });

  it('shows the source when a page is nested too deeply to read', () => {
    const source = '<div>'.repeat(50_000) + 'Text';
    expect(web(source).blocks[0]!.node.tag).toBe('pre');
  });

  it('captions figures and keeps code spacing', () => {
    const note = web('<figure><img src="a.png"><figcaption>Dawn</figcaption></figure><p><img src="b.png" alt="Lake"></p><pre>a\n  <b>b</b></pre>');
    expect(note.blocks.map(b => b.figures)).toEqual([true, true, false]);
    expect(body(note)[1]).toContain('<figcaption>Lake</figcaption>');
    expect(body(note)[2]).toBe('<pre data-language=""><code>a\n  b</code></pre>');
  });
});
