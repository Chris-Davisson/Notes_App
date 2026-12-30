import { EditorState } from '@codemirror/state';
import { history, undo, redo } from '@codemirror/commands';
import { describe, it, expect } from 'vitest';
import { keymap, type EditorView } from '@codemirror/view';
import { exactText, insertExact, source } from './exact';
import { stablePreview, passage } from './stable';
/** Runs the preview's own binding, falling back to nothing the way an unhandled key would. */
function press(doc: string, key: string, at: number) {
  const view = {
    state: EditorState.create({ doc, extensions: [exactText(doc), stablePreview], selection: { anchor: at } }),
    dispatch(spec: Parameters<EditorState['update']>[0]) {
      view.state = view.state.update(spec).state;
    },
  };
  const bindings = view.state.facet(keymap).flat();
  bindings.find((b) => b.key === key)?.run?.(view as unknown as EditorView);
  return source(view.state);
}
function select(doc: string, anchor = 0, head = doc.length, raw = false) {
  return passage(EditorState.create({ doc, extensions: [exactText(doc), raw ? [] : stablePreview], selection: { anchor, head } }));
}
describe('stable preview', () => {
  it('preserves mixed endings through a paste, replacement and history', () => {
    const raw = 'a\r\n日本語  \rb\n\n\tend';
    let state = EditorState.create({ extensions: [history(), exactText('')] });
    const dispatch = (tr: ReturnType<EditorState['update']>) => {
      state = tr.state;
    };
    dispatch(state.update(insertExact(state, raw)));
    expect(source(state)).toBe(raw);
    dispatch(state.update({ changes: { from: 0, to: 1, insert: 'word' } }));
    expect(source(state)).toBe(raw.replace('a', 'word'));
    dispatch(state.update(insertExact(state, 'changed\n', true)));
    undo({ state, dispatch });
    expect(source(state)).toBe(raw.replace('a', 'word'));
    redo({ state, dispatch });
    expect(source(state)).toBe('changed\n');
  });
  it('includes matched delimiters only for complete selections', () => {
    expect(select('a **bold**.', 4, 8).plain).toBe('**bold**');
    expect(select('a **bold**.', 4, 6).plain).toBe('bo');
    expect(select('a **bold**.', 4, 8, true).plain).toBe('bold');
    expect(select('[label](https://example.org)', 1, 6).html).toContain('href="https://example.org"');
  });
  it('leaves incomplete fences, JSON and template data literal', () => {
    for (const raw of ['{"value":"**literal**"}', '{{ **name** }}', '```json\n**unfinished**']) {
      const { plain, html } = select(raw);
      expect(plain).toBe(raw);
      expect(html).toContain('**');
      expect(html).not.toContain('<strong>');
    }
  });
  it('keeps tags balanced when replacing from a hidden boundary', () => {
    const raw = 'Use **word**.';
    const state = EditorState.create({ doc: raw, selection: { anchor: 4, head: 8 }, extensions: [stablePreview, exactText(raw)] });
    expect(source(state.update(insertExact(state, 'ca')).state)).toBe('Use **card**.');
  });
  it('reports the selection in document offsets, so a cut removes what it copied', () => {
    const doc = 'first line\r\nCUT THIS\r\nlast **word**';
    for (const raw of [true, false]) {
      const { plain, from, to } = select(doc, 11, 19, raw);
      expect({ plain, from, to }).toEqual({ plain: 'CUT THIS', from: 11, to: 19 });
      const all = select(doc, 0, doc.length - 2, raw);
      expect(all).toMatchObject({ plain: doc, from: 0, to: doc.length - 2 });
    }
  });
  it('removes the mark when Backspace starts a formatted line', () => {
    const start = (doc: string, word: string) => press(doc, 'Backspace', doc.indexOf(word));
    expect(start('# Title', 'Title')).toBe('Title');
    expect(start('Intro\n## Title', 'Title')).toBe('Intro\nTitle');
    expect(press('Intro\n## Title', 'Backspace', 6)).toBe('Intro\nTitle');
    expect(start('Intro\n- item', 'item')).toBe('Intro\nitem');
    expect(start('- one\n  - two', 'two')).toBe('- one\n  two');
    expect(start('1. one\n2. two', 'two')).toBe('1. one\ntwo');
    expect(start('- [ ] task', 'task')).toBe('task');
    expect(start('> - item', 'item')).toBe('> item');
    expect(start('> quote', 'quote')).toBe('quote');
  });
  it('keeps ordinary Backspace and Delete elsewhere', () => {
    expect(press('- item', 'Backspace', 3)).toBe('- tem');
    expect(press('one\ntwo', 'Backspace', 4)).toBe('onetwo');
    expect(press('Title\n---\nnext', 'Backspace', 10)).toBe('Title\n---next');
    expect(press('one\n- two', 'Delete', 3)).toBe('onetwo');
    expect(press('one\ntwo', 'Delete', 3)).toBe('onetwo');
    expect(press('\n## Title', 'Delete', 0)).toBe('## Title');
  });
  it('formats Markdown between prompt tags', () => {
    const { plain, html } = select('<rules>\n- **Never** guess\n</rules>\n<user_info>\n## Next\n</user_info>');
    expect(plain).toContain('<rules>\n- **Never** guess');
    expect(html).toContain('&lt;rules&gt;');
    expect(html).toContain('<strong>Never</strong> guess');
    expect(html).toContain('<h2>');
    expect(html).not.toMatch(/\*\*|##/);
    expect(select('Text\n</rules>\n---\nmore').html).not.toContain('<h2>');
    expect(select('<title>A</title>\n- **b**').html).toContain('<strong>b</strong>');
  });
  it('keeps comments, preformatted blocks and scripts literal', () => {
    for (const raw of ['<!--\n**a**\n\n**b**\n-->', '<pre>\n**a**\n\n**b**\n</pre>', '<script>\n**a**\n</script>', '<!-- **a**']) {
      expect(select(raw).html).not.toContain('<strong>');
      expect(select(raw + '\n\n**after**').plain).toBe(raw + '\n\n**after**');
    }
    expect(select('<!-- **a** -->\n**after**').html).toContain('<strong>after</strong>');
    expect(select('> <!--\n\n**after**').html).toContain('<strong>after</strong>');
  });
  it('emits only safe formatting', () => {
    const { html } = select('- **word**\n- `code`\n\n[x](javascript:alert)\n\n<img src="https://evil">');
    expect(html).toContain('<ul>');
    expect(html).toContain('<strong>word</strong>');
    expect(html).toContain('<code>code</code>');
    expect(html).not.toMatch(/<img|href=|<script/);
  });
});
