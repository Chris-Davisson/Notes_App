import { describe, expect, it } from 'vitest';
import { articleHead, articleMarkdown, articleTemplate, isArticleMarkdown, isHeaderKey, factKey, propertyLabel, readFrontmatter, yamlScalar } from '.';

const NOTE = `---
layout: article
title: "Tidal Bore"
aliases: [Bore wave, 'Mascaret']
tags:
  - oceanography
  - "#rivers"
first-observed: 1880 # roughly
related: [[Estuaries]]
nested:
  child: ignored
---

# Tidal Bore
`;

describe('article frontmatter', () => {
  it('reads scalars, inline lists, block lists and wikilinks, skipping nested maps', () => {
    const fm = readFrontmatter(NOTE);
    expect(fm.properties).toEqual([
      { key: 'layout', value: 'article', line: 2 },
      { key: 'title', value: 'Tidal Bore', line: 3 },
      { key: 'aliases', value: ['Bore wave', 'Mascaret'], line: 4 },
      { key: 'tags', value: ['oceanography', '#rivers'], line: 5 },
      { key: 'first-observed', value: '1880', line: 8 },
      { key: 'related', value: '[[Estuaries]]', line: 9 },
    ]);
    expect(NOTE.slice(fm.end)).toBe('\n# Tidal Bore\n');
  });

  it('splits the header from the info box facts', () => {
    const head = articleHead(readFrontmatter(NOTE));
    expect(head).toMatchObject({ title: 'Tidal Bore', aliases: ['Bore wave', 'Mascaret'], tags: ['oceanography', 'rivers'] });
    expect(head.facts.map((f) => f.key)).toEqual(['first-observed', 'related']);
  });

  it('opts in with layout: article only', () => {
    expect(isArticleMarkdown(NOTE)).toBe(true);
    expect(isArticleMarkdown('---\nlayout: Article\r\n---\r\ntext')).toBe(true);
    expect(isArticleMarkdown('---\nlayout: page\n---\n')).toBe(false);
    expect(isArticleMarkdown('layout: article\n')).toBe(false);
    expect(isArticleMarkdown('---\nlayout: article\n')).toBe(false);
  });

  it('has no properties without a closed leading fence', () => {
    expect(readFrontmatter('# Title\n---\na: 1\n---')).toEqual({ properties: [], end: 0 });
    expect(readFrontmatter('﻿---\na: 1\n---').properties).toEqual([{ key: 'a', value: '1', line: 2 }]);
  });

  it('labels keys and starts new articles as articles', () => {
    expect(propertyLabel('first-observed')).toBe('First observed');
    expect(propertyLabel('dateOfBirth')).toBe('Date of birth');
    const text = articleTemplate('Tidal Bore');
    expect(isArticleMarkdown(text)).toBe(true);
    expect(articleHead(readFrontmatter(text)).tags).toEqual([]);
  });
});

describe('writing an article', () => {
  it('writes a note that reads back as the same article', () => {
    const text = articleMarkdown({
      title: 'Tidal bore',
      summary: "A wave against a river's current: upstream",
      aliases: ['Bore wave', 'Mascaret, French'],
      tags: ['#oceanography'],
      image: '../Media/bore.png',
      facts: [{ label: 'First observed', value: '1880' }, { label: 'Location', value: '[[Estuaries]]' }],
      lead: 'A **tidal bore** is a wave.',
      sections: [{ heading: 'Formation', body: 'Tides funnel in.' }],
      seeAlso: [{ label: 'Estuaries [old]', href: 'Estuaries.md', summary: 'Where rivers meet the sea' }],
      sources: [{ label: 'Field notes', href: 'Sources/Field%20notes.md' }],
    });
    expect(isArticleMarkdown(text)).toBe(true);
    const head = articleHead(readFrontmatter(text));
    expect(head).toMatchObject({ summary: "A wave against a river's current: upstream", aliases: ['Bore wave', 'Mascaret, French'], tags: ['oceanography'], image: '../Media/bore.png' });
    expect(head.facts.map((f) => [propertyLabel(f.key), f.value])).toEqual([['First observed', '1880'], ['Location', '[[Estuaries]]']]);
    expect(text).toContain('# Tidal bore\n\nA **tidal bore** is a wave.\n\n## Formation\n\nTides funnel in.\n\n## See also\n\n- [Estuaries \\[old\\]](Estuaries.md) — Where rivers meet the sea\n\n## Sources\n\n- [Field notes](Sources/Field%20notes.md)\n');
  });

  it('reads generated Unicode keys, numbers, quotes and literal hashes back unchanged', () => {
    const summary = 'The "old" path #2 at C:\\Notes';
    const aliases = ["O'Brien", 'A, B', 'Say "hi", again'];
    const text = articleMarkdown({
      title: 'Places', lead: 'Lead', aliases, summary,
      facts: [{ label: '都市', value: '東京' }, { label: '3D', value: 'yes' }],
    });
    expect(articleHead(readFrontmatter(text))).toMatchObject({
      aliases, summary, facts: [{ key: '都市', value: '東京' }, { key: '3d', value: 'yes' }],
    });
  });

  it('quotes only what YAML would misread', () => {
    expect(['Plain words', 'yes', '12', '2026-01-01', 'a: b', '[[X]]', 'x #y'].map((v) => yamlScalar(v)))
      .toEqual(['Plain words', '"yes"', '"12"', '"2026-01-01"', '"a: b"', '"[[X]]"', '"x #y"']);
    expect(yamlScalar('a, b', true)).toBe('"a, b"');
    expect(factKey('  First observed! ')).toBe('first-observed');
    expect(isHeaderKey('Image')).toBe(true);
  });
});
