import { expect, it } from 'vitest';
import { AGENT_GUIDE } from '../../shared/agent-guide';
import { articleHead, isArticleMarkdown, readFrontmatter } from '../../shared/article';
import { agentDocument, agentPath } from '../../shared/agent-path';
import { parseCanvas } from '../../shared/canvas-format';
import { toWsPath } from '../../shared/workspace-path';
import { actions, allowed, discover } from './actions';
import { checkAnchor, checkNote, editNote, editSpatial, outline, wikiIndex } from './documents';

it('includes a Page example that the production parser can open', () => {
  const json = AGENT_GUIDE.split('```json\n')[1]!.split('\n```')[0]!;
  const result = parseCanvas(json);
  expect(result).toMatchObject({ ok: true, canvas: { data: {
    nodes: [{ id: 'intro', type: 'text', text: '# Plan\nFirst steps' }], edges: [],
  } } });
});

it('restricts agent paths to visible, portable workspace entries', () => {
  for (const path of ['../secret.md', 'a/../b.md', 'C:/data.md', '/path.md', 'a\\b.page', '.git/config.md',
    'a/.hidden/plan.md', 'x//a.md', 'nul.page', 'test.md:stream.page', 'file\0name.md']) {
    expect(agentPath(path), path).toBe(false);
  }
  for (const ext of ['md', 'MDX', 'markdown', 'page', 'canvas', 'kanban']) expect(agentDocument('東京/🌱.' + ext)).toBe(true);
  for (const ext of ['txt', 'json', 'js', 'html', 'env', 'pdf']) expect(agentDocument('My file.' + ext)).toBe(false);
});

it('accepts only bounded, plain Page text and known arguments', () => {
  const schema = actions.create_page.schema;
  const path = 'Test.page';
  expect(schema.safeParse({ path }).success).toBe(true);
  expect(schema.safeParse({ path, text: '# Heading\nMilk 🥛' }).success).toBe(true);
  for (const text of ['<html>', '```html\nHello\n```', '~~~js', 'a\0b', 'x'.repeat(8193)]) {
    expect(schema.safeParse({ path, text }).success).toBe(false);
  }
  expect(schema.safeParse({ path, replace: true }).success).toBe(false);
  expect(actions.list_documents.schema.safeParse({ offset: -1 }).success).toBe(false);
  expect(actions.search_workspace.schema.safeParse({ query: ' ' }).success).toBe(false);
});

it('reveals one schema at a time and keeps Page creation distinct from editing', () => {
  expect(JSON.stringify(discover({}, 'read'))).not.toContain('properties');
  const spatial = discover({ topic: 'spatial' }, 'create');
  expect(spatial.actions).toEqual([
    expect.objectContaining({ action: 'create_page', enabled: true }),
    expect.objectContaining({ action: 'create_canvas', enabled: false }),
    expect.objectContaining({ action: 'edit_spatial', enabled: false }),
  ]);
  expect(JSON.stringify(spatial)).not.toMatch(/properties|add_task/);
  expect(discover({ action: 'edit_note' }, 'edit')).toMatchObject({
    enabled: true, tool: 'notes_write', input: { required: ['path', 'revision', 'text'] },
  });
  expect(() => discover({ action: 'constructor' }, 'edit')).toThrow('Unknown action');
  expect(allowed('off', 'read_document')).toBe(false);
  expect(allowed('read', 'draft_note')).toBe(true);
  expect(allowed('read', 'preview_wiki')).toBe(true);
  expect(allowed('create', 'create_wiki')).toBe(false);
});

it('edits a unique literal passage or appends using the original line endings', () => {
  expect(editNote('Start\r\nEnd', 'One\nTwo')).toBe('Start\r\nEnd\r\nOne\r\nTwo');
  expect(editNote('Start\r\nEnd', '$&\nDone', 'End')).toBe('Start\r\n$&\r\nDone');
  expect(editNote('Start\n', 'Next')).toBe('Start\nNext');
  for (const match of ['', 'missing', 'aa']) expect(() => editNote('aaa', 'x', match)).toThrow('exactly once');
  expect(() => editNote('All', '', 'All')).toThrow('entire note');
  expect(() => checkNote(toWsPath('Tasks.md'), '---\nkanban-plugin: board\n---\n')).toThrow('Kanban');
});

const canvas = toWsPath('Map.canvas');
const card = { id: 'a', type: 'text', text: 'Hello', x: 1, y: 2, width: 300, height: 200, 'x-color': 'rose' };

it('locates headings including nested sections and excludes code and frontmatter', async () => {
  const body = '---\n# comment\n---\n# Parent\n## First\n~~~\n# Code\n~~~\n## Second\n😀\n\nNext\n====\n';
  const { headings, nextOffset } = await outline(toWsPath('Test.md'), body, 0, 3);
  expect(headings?.map((h) => h.heading)).toEqual(['# Parent', '## First', '## Second']);
  expect(nextOffset).toEqual(3);
  expect(body.slice(headings![0]!.offset, headings![0]!.endOffset)).toBe('# Parent\n## First\n~~~\n# Code\n~~~\n## Second\n😀\n\n');
  expect((await outline(toWsPath('Test.md'), body, 3, 3)).headings?.[0]).toMatchObject({ line: 12, depth: 1 });
});

it('paginates cards and edges together without dumping full text or extensions', async () => {
  const text = JSON.stringify({ nodes: [card, { ...card, id: 'b', text: 'z'.repeat(500) }],
    edges: [{ id: 'e', fromNode: 'a', toNode: 'b' }] });
  const first = await outline(canvas, text, 0, 2);
  expect(first.cards?.[1]?.preview).toHaveLength(160);
  expect(first.cards?.[0]).not.toHaveProperty('x-color');
  expect(first.nextOffset).toBe(2);
  expect(await outline(canvas, text, 2, 2)).toMatchObject({ cards: [], connections: [{ id: 'e' }], nextOffset: null });
});

it('edits a batch by stable ID while keeping unknown objects, metadata and formatting', () => {
  const unknown = { id: 'future', type: 'extension', extra: 42 };
  const original = JSON.stringify({ nodes: [unknown, card], edges: [], 'x-layout': true }, null, '\t').replace(/\n/g, '\r\n');
  const saved = editSpatial(canvas, original, [
    { op: 'move', id: 'a', x: 3, y: 4, width: 330 },
    { op: 'set_text', id: 'a', text: 'Updated' },
    { op: 'add_text', id: 'b', text: 'Second', x: 400, y: 0 },
    { op: 'connect', id: 'e', fromNode: 'a', toNode: 'b' },
    { op: 'label_edge', id: 'e', label: 'Next' },
  ]);
  expect(saved).toContain('\r\n\t"nodes"');
  expect(JSON.parse(saved)).toMatchObject({
    'x-layout': true,
    nodes: [unknown, { ...card, x: 3, y: 4, width: 330, text: 'Updated' }, { id: 'b' }],
    edges: [{ id: 'e', label: 'Next' }],
  });
  expect(JSON.parse(editSpatial(canvas, saved, [{ op: 'disconnect', id: 'e' }])).edges).toEqual([]);
});

it('rejects locked cards, reused IDs, malformed documents and missing endpoints', () => {
  const original = JSON.stringify({ nodes: [{ ...card, 'x-locked': true }], edges: [] });
  expect(() => editSpatial(canvas, original, [{ op: 'set_text', id: 'a', text: 'B' }])).toThrow('locked');
  expect(() => editSpatial(canvas, original, [{ op: 'add_text', id: 'a', text: 'B', x: 0, y: 0 }])).toThrow('Duplicate');
  expect(() => editSpatial(canvas, '{', [])).toThrow('Invalid');
  expect(() => editSpatial(canvas, original, [{ op: 'connect', id: 'e', fromNode: 'a', toNode: 'x' }])).toThrow('endpoints');
});

it('requires task anchors to address an existing source line or unique card', () => {
  const node = { kind: 'node', id: 'a' } as const;
  const note = toWsPath('Note.md');
  expect(() => checkAnchor(note, 'first\r\nsecond', { kind: 'line', line: 2 })).not.toThrow();
  expect(() => checkAnchor(note, 'first', { kind: 'line', line: 2 })).toThrow('line');
  expect(() => checkAnchor(note, 'first', node)).toThrow('line');
  expect(() => checkAnchor(canvas, JSON.stringify({ nodes: [card] }), node)).not.toThrow();
  expect(() => checkAnchor(canvas, JSON.stringify({ nodes: [card, card] }), node)).toThrow('unique');
  expect(() => checkAnchor(canvas, '{}', node)).toThrow('unique');
});

it('groups wiki entries and escapes Markdown labels and relative paths', () => {
  const first = { path: toWsPath('Plan #2.md'), label: 'Plan [2]', section: 'Work', summary: 'Schedule' };
  const page = { path: toWsPath('Guides/Map.page'), section: 'Work' };
  const index = toWsPath('Guides/Home.md');
  const text = wikiIndex(index, 'Wiki', 'Intro', [first, page]);
  expect(text).toBe('# Wiki\n\nIntro\n\n## Work\n\n- [Plan \\[2\\]](../Plan%20%232.md) — Schedule\n- [Map](./Map.page)\n');
  expect(() => wikiIndex(index, 'Wiki', undefined, [first, first])).toThrow('only once');
});

it('teaches wiki articles: a guide example the Article view opens, and article actions with checked input', () => {
  const example = AGENT_GUIDE.split('```markdown\n')[1]!.split('\n```')[0]!;
  expect(isArticleMarkdown(example)).toBe(true);
  expect(articleHead(readFrontmatter(example)).facts.map((f) => f.key)).toEqual(['type', 'location']);
  expect(discover({ topic: 'wiki' }, 'read')).toMatchObject({ workflow: expect.stringContaining('create_article') });
  expect(allowed('read', 'preview_article')).toBe(true);
  expect(allowed('create', 'create_article')).toBe(false);
  expect(allowed('edit', 'create_article')).toBe(true);
  const schema = actions.create_article.schema;
  expect(schema.safeParse({ path: 'Tidal bore.md', title: 'Tidal bore', lead: 'A **tidal bore** is a wave.', facts: [{ label: 'Type', value: 'Wave' }] }).success).toBe(true);
  expect(schema.safeParse({ path: 'a.md', title: 'A', lead: '   ' }).success).toBe(false);
  expect(schema.safeParse({ path: 'a.md', title: 'A', lead: 'x', layout: 'other' }).success).toBe(false);
  expect(schema.safeParse({ path: 'a.md', title: 'A', lead: 'x', facts: [{ label: 'Bad\nlabel', value: 'v' }] }).success).toBe(false);
});
