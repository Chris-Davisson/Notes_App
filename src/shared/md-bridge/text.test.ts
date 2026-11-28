import { describe, expect, it } from 'vitest';
import type { Node as PmNode } from 'prosemirror-model';
import { mdBridge, textSchema } from '.';

const docOf = (lines: string[]): PmNode =>
  textSchema.nodes.doc!.create(
    null,
    lines.map((l) => textSchema.nodes.paragraph!.create(null, l ? textSchema.text(l) : null)),
  );

describe('md-bridge .txt (Phase 4 decision 7)', () => {
  it.each(['', 'one', 'a\nb\n', 'a\r\nb\r\n', 'mixed\r\nends\nhere', '\n\n', 'trailing\n'])('loads %j as one paragraph per line and saves it back unchanged', (text) => {
    const { session, doc } = mdBridge.loadText(text);
    expect(doc.childCount).toBe(text.split(/\r?\n/).length);
    const r = mdBridge.saveText(session, doc);
    expect(r).toMatchObject({ mode: 'unchanged', text });
  });

  it('changes one line and keeps every other line and its ending', () => {
    const text = 'alpha\r\nbeta\nGamma\r\n';
    const { session } = mdBridge.loadText(text);
    const r = mdBridge.saveText(session, docOf(['alpha', 'beta two', 'Gamma', '']));
    expect(r.text).toBe('alpha\r\nbeta two\nGamma\r\n');
  });

  it('gives inserted lines the file’s majority ending', () => {
    const { session } = mdBridge.loadText('a\r\nb\r\nc\n');
    const r = mdBridge.saveText(session, docOf(['a', 'new', 'b', 'c', '']));
    expect(r.text).toBe('a\r\nnew\r\nb\r\nc\n');
    expect(mdBridge.saveText(r.session, docOf(['a', 'new', 'b', 'c', ''])).mode).toBe('unchanged');
  });

  it('deletes a line with its ending', () => {
    const { session } = mdBridge.loadText('a\nb\nc');
    expect(mdBridge.saveText(session, docOf(['a', 'c'])).text).toBe('a\nc');
  });
});

describe('md-bridge open (gate on demand, Phase 4 decision 3)', () => {
  it('returns the document before the gate and the same gate result as load', () => {
    const text = '# Title\n\nSome *text*.\n';
    const opened = mdBridge.open({ text, eol: 'lf' });
    expect(opened.doc.eq(mdBridge.load({ text, eol: 'lf' }).doc)).toBe(true);
    expect(opened.gate()).toEqual(mdBridge.load({ text, eol: 'lf' }).roundTrip);
    expect(opened.gate()).toBe(opened.gate());
  });
});
