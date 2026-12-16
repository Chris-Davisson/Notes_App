import { describe, expect, it } from 'vitest';
import { addProp, parseProps, quote, removeProp, renameProp, setItems, setValue } from './properties';

const fm = [
  '# a comment',
  'title: "Tidal: Bore"',
  'status: draft # still writing',
  'tags: [ocean, "a, b"]',
  'aliases:',
  '  - Bore wave',
  '  - Mascaret',
  'done: false',
  'when: 2026-12-15',
  'at: 2026-12-15T09:30',
  'count: 12',
  'location: "[[Estuaries]]"',
  'meta:',
  '  author: Ana',
  'cssclasses:',
  'notes: |',
  '  line one',
  'empty:',
];

describe('properties', () => {
  const props = parseProps(fm);
  const by = (k: string) => props.find((p) => p.key === k)!;

  it('reads each kind and skips comments', () => {
    expect(props.map((p) => [p.key, p.kind])).toEqual([
      ['title', 'text'], ['status', 'text'], ['tags', 'list'], ['aliases', 'list'], ['done', 'checkbox'], ['when', 'date'],
      ['at', 'datetime'], ['count', 'number'], ['location', 'text'], ['meta', 'complex'], ['cssclasses', 'list'], ['notes', 'complex'], ['empty', 'text'],
    ]);
    expect(by('title').value).toBe('Tidal: Bore');
    expect(by('status').value).toBe('draft');
    expect(by('tags').items).toEqual(['ocean', 'a, b']);
    expect(by('aliases').items).toEqual(['Bore wave', 'Mascaret']);
    expect(by('location').value).toBe('[[Estuaries]]');
  });

  it('rewrites only the changed property, keeping list style and quoting', () => {
    const tagged = setItems(fm, by('tags'), ['ocean', 'a, b', 'rivers']);
    expect(tagged[3]).toBe('tags: [ocean, "a, b", rivers]');
    expect(tagged.filter((_, i) => i !== 3)).toEqual(fm.filter((_, i) => i !== 3));
    expect(setItems(fm, by('aliases'), ['Bore wave']).slice(4, 6)).toEqual(['aliases:', '  - Bore wave']);
    expect(setItems(fm, by('cssclasses'), ['wide']).slice(14, 16)).toEqual(['cssclasses:', '  - wide']);
    expect(setValue(fm, by('title'), 'Tidal: Bore')[1]).toBe('title: "Tidal: Bore"');
    expect(setValue(fm, by('title'), 'Plain')[1]).toBe('title: Plain');
    expect(setValue(fm, by('done'), 'true')[7]).toBe('done: true');
    expect(setValue(fm, by('location'), '[[Rivers]]')[11]).toBe('location: "[[Rivers]]"');
    expect(setValue(fm, by('empty'), '')).toEqual(fm);
  });

  it('renames, removes and adds', () => {
    expect(renameProp(fm, by('meta'), 'info').slice(12, 14)).toEqual(['info:', '  author: Ana']);
    expect(renameProp(fm, by('count'), 'my count')[10]).toBe('my count: 12');
    expect(removeProp(fm, by('aliases'))).toEqual([...fm.slice(0, 4), ...fm.slice(7)]);
    expect(addProp(['a: 1', ''], 'tags', 'list')).toEqual(['a: 1', 'tags: []', '']);
    expect(addProp([], 'done', 'checkbox')).toEqual(['done: false']);
  });

  it('quotes text YAML would read as something else', () => {
    expect(['plain', 'true', '12', '2026-01-01', '#tag', 'a: b', ''].map((v) => quote(v))).toEqual(['plain', '"true"', '"12"', '"2026-01-01"', '"#tag"', '"a: b"', '""']);
  });
});

describe('new lists', () => {
  it('fill an empty `[]` list with `- item` lines', () => {
    const lines = ['tags: []'];
    expect(setItems(lines, parseProps(lines)[0]!, ['a'])).toEqual(['tags:', '  - a']);
  });
});
