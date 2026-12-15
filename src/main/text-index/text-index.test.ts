import { mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileChange } from '../../contracts/watcher';
import type { SearchResult } from '../../contracts/text-index';
import { tempWorkspace } from '../test-fixtures';
import { SearchIndex } from './engine';
import { searchableText } from './extract';
import { fold, parseQuery, termCounts, words } from './query';
import { hasPhrases, snippetsOf } from './snippets';
import { createWorkerCore, type FromWorker, type ToWorker } from './worker-core';

const search = (index: SearchIndex, q: string) => index.search(parseQuery(q)).map((c) => c.path);

describe('query', () => {
  it('matches the shared Rust pilot fixtures', async () => {
    // Parse JSON directly so __proto__ stays an ordinary token in the fixture.
    const termCases = JSON.parse(await readFile(new URL('../../../native/term-counts/fixtures.json', import.meta.url), 'utf8'));
    for (const [text, expected] of termCases) {
      const { counts, length } = termCounts(text);
      expect([Object.fromEntries(counts), length]).toEqual(expected);
    }
  });

  it('counts long notes token by token using the same words as queries', () => {
    const line = 'CAFÉ Café ecole 🎹 工作 abc_123 𐐀 ' + 'x'.repeat(65) + '\n';
    const { counts, length } = termCounts(line.repeat(10000));
    const expected = new Map<string, number>();
    for (const word of words(line)) expected.set(word, (expected.get(word) ?? 0) + 10000);
    expect(counts).toEqual(expected);
    expect(length).toBe(words(line).length * 10000);
    expect(termCounts('Next').length).toBe(1);
  });

  it('folds case and accents', () => {
    expect(fold('Café ÉCOLE')).toBe('cafe ecole');
  });

  it('parses words, a trailing prefix, phrases and folders', () => {
    expect(parseQuery('Alpha be')).toEqual({ terms: ['alpha'], prefix: 'be', phrases: [], folders: [] });
    expect(parseQuery('alpha beta ')).toEqual({ terms: ['alpha', 'beta'], prefix: null, phrases: [], folders: [] });
    expect(parseQuery('"Red Fox" in:Notes/Animals/ den')).toEqual({ terms: [], prefix: 'den', phrases: [['red', 'fox']], folders: ['notes/animals'] });
    expect(parseQuery('"half open')).toMatchObject({ phrases: [['half', 'open']] });
  });
});

describe('index', () => {
  it('keeps reactivated words and exact matches even with dozens of common expansions', () => {
    const index = new SearchIndex();
    index.set('one.md', 'zebra');
    expect(search(index, 'zebra')).toEqual(['one.md']);
    index.set('one.md', 'pony');
    expect(search(index, 'zebra')).toEqual([]);
    index.set('one.md', 'zebra');
    expect(search(index, 'zebra')).toEqual(['one.md']);
    const expansions = Array.from({ length: 80 }, (_, i) => 'zebra' + i).join(' ');
    index.set('two.md', expansions);
    index.set('three.md', expansions);
    expect(search(index, 'zebra')).toContain('one.md');
  });

  it('needs every word, matches the last as a prefix, and ranks file names first', () => {
    const index = new SearchIndex();
    index.set('notes/fox.md', 'The quick brown animal.');
    index.set('notes/den.md', 'A fox sleeps in a den. The fox is quick.');
    index.set('notes/other.md', 'Nothing to see.');
    expect(search(index, 'fox')).toEqual(['notes/fox.md', 'notes/den.md']);
    expect(search(index, 'quick fo')).toEqual(['notes/fox.md', 'notes/den.md']);
    expect(search(index, 'fox nothing')).toEqual([]);
    expect(search(index, 'zzz')).toEqual([]);
    expect(search(index, 'in:notes/ sle')).toEqual(['notes/den.md']);
    expect(search(index, 'in:elsewhere fox')).toEqual([]);
  });

  it('replaces, removes and removes a folder', () => {
    const index = new SearchIndex((p) => p.toLowerCase());
    index.set('a/One.md', 'apple');
    index.set('a/b/two.md', 'apple banana');
    index.set('c.md', 'apple');
    index.set('A/one.md', 'cherry');
    expect(index.size).toBe(3);
    expect(search(index, 'apple').sort()).toEqual(['a/b/two.md', 'c.md']);
    expect(index.removeUnder('a').sort()).toEqual(['A/one.md', 'a/b/two.md']);
    expect(search(index, 'apple')).toEqual(['c.md']);
    expect(index.remove('c.md')).toBe(true);
    expect(index.size).toBe(0);
  });

  it('ignores words too long to be words', () => {
    const index = new SearchIndex();
    index.set('a.md', `${'x'.repeat(65)} real`);
    expect(index.dump().map((l) => l.split('\t')[0])).toEqual(['a', 'md', 'real']);
  });
});

describe('searchable text', () => {
  it('takes a board\'s cards, labels and files, and a page\'s visible text', () => {
    const board = JSON.stringify({ nodes: [{ id: 't', type: 'text', text: 'Plan the launch', x: 0, y: 0, width: 1, height: 1 }, { id: 'f', type: 'file', file: 'notes/spec.md', x: 0, y: 0, width: 1, height: 1 }, { id: 'g', type: 'group', label: 'Phase two', x: 0, y: 0, width: 1, height: 1 }], edges: [{ id: 'e', fromNode: 't', toNode: 'f', label: 'depends on' }] });
    expect(searchableText('b.canvas', board).split('\n')).toEqual(['Plan the launch', 'notes/spec.md', 'Phase two', 'depends on']);
    expect(searchableText('lecture.page', board).split('\n')).toEqual(['Plan the launch', 'notes/spec.md', 'Phase two', 'depends on']);
    const page = searchableText('p.html', '<html><head><style>.x{}</style><script>var hidden=1</script></head><body><h1>Title &amp; more</h1><p>Body&#x21;</p></body></html>');
    expect(page).toContain('Title & more');
    expect(page).toContain('Body!');
    expect(page).not.toContain('hidden');
  });
});

describe('snippets and phrases', () => {
  it('shows the actual phrase over partial matches, including folded words and phrases across lines', () => {
    const q = parseQuery('"project plan"');
    const text = 'project\nproject\nplan\nThe próject, plan\n';
    expect(snippetsOf(text, q)).toEqual([{ line: 4, text: 'The próject, plan', ranges: [[4, 17]] }]);
    expect(snippetsOf('Project\r\nplan', q)).toEqual([{ line: 1, text: 'Project plan', ranges: [[0, 12]] }]);
    expect(snippetsOf('project extra plan', q)).toEqual([]);
  });

  it('finds whole words and the prefix, keeping offsets through accents', () => {
    const q = parseQuery('café fo');
    const [s] = snippetsOf('line one\nA Café near the forest, a fox.\nnone', q);
    expect(s?.line).toBe(2);
    expect(s?.ranges.map(([a, b]) => s.text.slice(a, b))).toEqual(['Café', 'forest', 'fox']);
  });

  it('numbers lines across CRLF, CR and LF, skipping lines where a word only appears inside another', () => {
    const text = 'foxes\r\nnothing\rmore\n\nThe Fox.\r\nfox again\nand a fox\nlast fox';
    expect(snippetsOf(text, parseQuery('fox ')).map((s) => [s.line, s.text])).toEqual([
      [5, 'The Fox.'],
      [6, 'fox again'],
      [7, 'and a fox'],
    ]);
    expect(snippetsOf('x'.repeat(500) + ' fox', parseQuery('fox '))[0]).toMatchObject({ line: 1, ranges: [[200 - 3, 200]] });
    expect(snippetsOf('none here', parseQuery('fox '))).toEqual([]);
  });

  it('checks phrases as consecutive whole words', () => {
    expect(hasPhrases('The red fox ran.', [['red', 'fox']])).toBe(true);
    expect(hasPhrases('The red, quick fox.', [['red', 'fox']])).toBe(false);
  });
});

describe('worker core', () => {
  let ws: Awaited<ReturnType<typeof tempWorkspace>>;
  afterEach(() => ws?.dispose());

  function core() {
    const replies: FromWorker[] = [];
    const handle = createWorkerCore((m) => replies.push(m));
    let id = 0;
    const ask = async <T>(make: (id: number) => ToWorker): Promise<T> => {
      const want = ++id;
      handle(make(want));
      for (;;) {
        const r = replies.find((m) => m.type !== 'ready' && m.id === want);
        if (r && r.type !== 'ready') return r.result as T;
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    return { handle, replies, ask };
  }

  it('keeps agent searches independent of UI cancellation and filters before limiting', async () => {
    const { handle, ask } = core();
    for (const path of ['a.md', 'alpha.js', '.hidden/alpha.md']) handle({ type: 'set', path, text: 'alpha' });
    const query = (documentsOnly: boolean) => ask<SearchResult>((id) => ({ type: 'search', query: 'alpha', id, limit: 1, documentsOnly }));
    for (const reverse of [false, true]) {
      const [first, second] = await Promise.all([query(reverse), query(!reverse)]);
      expect(reverse ? first : second).toMatchObject({ total: 1, hits: [{ path: 'a.md' }] });
      expect((reverse ? second : first).total).toBe(3);
    }
  });

  it.skipIf(process.platform === 'win32')('keeps linked files out of the index after watcher changes', async () => {
    ws = await tempWorkspace({ 'private.txt': 'confidential' });
    await symlink(ws.abs('private.txt'), ws.abs('link.md'));
    const { handle, ask } = core();
    handle({ type: 'init', root: ws.root, caseInsensitive: false, textSizeLimitBytes: 1000, ignoreGlobs: [] });
    handle({ type: 'changes', changes: [{ type: 'create', stat: { path: 'link.md', kind: 'file', size: 1, mtimeMs: 1 } }] as FileChange[] });
    const result = await ask<SearchResult>((id) => ({ type: 'search', id, query: 'confidential', limit: 1, documentsOnly: true }));
    expect(result.total).toBe(0);
  });

  it('builds from the scan, follows changes, and checks phrases on disk', async () => {
    ws = await tempWorkspace({ 'a.md': 'alpha bravo', 'dir/b.md': 'alpha charlie', 'node_modules/x.md': 'alpha' });
    const { handle, replies, ask } = core();
    handle({ type: 'init', root: ws.root, caseInsensitive: false, textSizeLimitBytes: 1000, ignoreGlobs: ['node_modules'] });
    handle({ type: 'set', path: 'a.md', text: 'alpha bravo' });
    handle({ type: 'set', path: 'dir/b.md', text: 'alpha charlie' });
    handle({ type: 'ready' });
    const q = (query: string) => ask<SearchResult>((id) => ({ type: 'search', id, query, limit: 10 }));
    expect((await q('alpha')).hits.map((h) => h.path)).toEqual(['a.md', 'dir/b.md']);
    expect(replies.some((m) => m.type === 'ready')).toBe(true);
    await writeFile(ws.abs('a.md'), 'delta only');
    await mkdir(ws.abs('moved'));
    await rename(ws.abs('dir/b.md'), ws.abs('moved/b.md'));
    await rm(ws.abs('dir'), { recursive: true });
    const now = (path: string) => ({ path, kind: 'file' as const, size: 1, mtimeMs: 1 });
    handle({ type: 'changes', changes: [{ type: 'update', stat: now('a.md') }, { type: 'delete', path: 'dir' as never }, { type: 'create', stat: { ...now('moved'), kind: 'dir' } }] as FileChange[] });
    expect((await q('alpha')).hits.map((h) => h.path)).toEqual(['moved/b.md']);
    expect((await q('"alpha charlie"')).hits.map((h) => h.path)).toEqual(['moved/b.md']);
    expect((await q('"charlie alpha"')).hits).toEqual([]);
    const snippets = await ask<Record<string, { line: number }[]>>((id) => ({ type: 'snippets', id, query: 'delta', paths: ['a.md'] }));
    expect(snippets['a.md']?.[0]?.line).toBe(1);
    // A newer search answers older queued requests empty, without running them.
    handle({ type: 'snippets', id: 100, query: 'delta', paths: ['a.md'] });
    handle({ type: 'search', id: 101, query: 'delta', limit: 10 });
    handle({ type: 'search', id: 102, query: 'charlie', limit: 10 });
    const got = (want: number) => replies.find((m) => m.type !== 'ready' && m.id === want);
    while (!got(102)) await new Promise((resolve) => setImmediate(resolve));
    expect(got(100)).toMatchObject({ result: {} });
    expect(got(101)).toMatchObject({ result: { hits: [], total: 0 } });
    expect(got(102)).toMatchObject({ result: { total: 1 } });
  });

  it('reports partial phrase results and offers a complete check beyond the initial 400 candidates', async () => {
    ws = await tempWorkspace({ 'z.md': 'red fox' });
    const { handle, ask } = core();
    handle({ type: 'init', root: ws.root, caseInsensitive: false, textSizeLimitBytes: 1000, ignoreGlobs: [] });
    for (let i = 0; i < 401; i++) handle({ type: 'set', path: i + '.md', text: 'fox red' });
    handle({ type: 'set', path: 'z.md', text: 'red fox' });
    const query = (verifyAll: boolean) => ask<SearchResult>((id) => ({ type: 'search', id, query: '"red fox"', limit: 10, verifyAll }));
    expect(await query(false)).toMatchObject({ hits: [], partial: true });
    expect(await query(true)).toMatchObject({ hits: [{ path: 'z.md' }], total: 1 });
  });

  it('after a torture session of outside edits, equals a cold rebuild', async () => {
    const files: Record<string, string> = {};
    const vocab = ['red', 'green', 'blue', 'fox', 'den', 'café', 'note', 'plan', 'zeta', 'alpha'];
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const sentence = () => Array.from({ length: 3 + rand(8) }, () => vocab[rand(vocab.length)]).join(' ');
    for (let i = 0; i < 20; i++) files[`f${i % 4}/n${i}.md`] = sentence();
    ws = await tempWorkspace(files);
    const live = core();
    live.handle({ type: 'init', root: ws.root, caseInsensitive: false, textSizeLimitBytes: 10_000, ignoreGlobs: [] });
    for (const [path, text] of Object.entries(files)) live.handle({ type: 'set', path, text });
    live.handle({ type: 'ready' });
    const paths = new Set(Object.keys(files));
    for (let step = 0; step < 300; step++) {
      const list = [...paths];
      const pick = list[rand(list.length)]!;
      const op = rand(10);
      let changes: FileChange[];
      const st = (path: string, kind: 'file' | 'dir' = 'file') => ({ path, kind, size: 1, mtimeMs: step }) as never;
      if (op < 6 || list.length < 3) {
        await writeFile(ws.abs(pick), sentence());
        changes = [{ type: 'update', stat: st(pick) }];
      } else if (op < 8) {
        const to = `f${rand(5)}/m${step}.md`;
        await mkdir(join(ws.root, to.split('/')[0]!), { recursive: true });
        await rename(ws.abs(pick), ws.abs(to));
        paths.delete(pick);
        paths.add(to);
        changes = [{ type: 'delete', path: pick as never }, { type: 'create', stat: st(to) }];
      } else if (op < 9 && list.length > 12) {
        await rm(ws.abs(pick));
        paths.delete(pick);
        changes = [{ type: 'delete', path: pick as never }];
      } else {
        const to = `new/c${step}.md`;
        await mkdir(join(ws.root, 'new'), { recursive: true });
        await writeFile(ws.abs(to), sentence());
        paths.add(to);
        changes = [{ type: 'create', stat: st(to) }];
      }
      live.handle({ type: 'changes', changes });
    }
    const liveDump = await live.ask<string[]>((id) => ({ type: 'dump', id }));
    const cold = core();
    cold.handle({ type: 'init', root: ws.root, caseInsensitive: false, textSizeLimitBytes: 10_000, ignoreGlobs: [] });
    cold.handle({ type: 'changes', changes: [{ type: 'create', stat: { path: '', kind: 'dir', size: 0, mtimeMs: 0 } as never }] });
    const coldDump = await cold.ask<string[]>((id) => ({ type: 'dump', id }));
    expect(paths.size).toBeGreaterThan(12);
    expect(liveDump.length).toBeGreaterThan(60);
    expect(liveDump).toEqual(coldDump);
  });
});
