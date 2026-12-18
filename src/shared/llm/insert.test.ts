import { describe, expect, it } from 'vitest';
import {
  cleanMarkdownOutput,
  cleanScalarOutput,
  insertIntoArticlePart,
  parseTagsOutput,
  setFrontmatterField,
} from './insert';

describe('shared/llm/insert', () => {
  it('sets and updates frontmatter properties while preserving CRLF and other fields', () => {
    const doc = [
      '---',
      'layout: article',
      'summary: Old summary',
      'tags:',
      '  - alpha',
      '  - beta',
      '---',
      '',
      '# Solar Sail',
      '',
      'Lead paragraph.',
    ].join('\r\n');

    const withImage = setFrontmatterField(doc, 'image', 'solar-sail-icon.svg');
    expect(withImage).toContain('image: solar-sail-icon.svg\r\n---');
    expect(withImage).toContain('layout: article\r\n');

    const withTags = setFrontmatterField(withImage, 'tags', ['space', 'propulsion']);
    expect(withTags).toContain('tags: [space, propulsion]\r\n');
    expect(withTags).not.toContain('  - alpha');

    const withSummary = setFrontmatterField(withTags, 'summary', 'A spacecraft propelled by light: photons transfer momentum.');
    expect(withSummary).toContain('summary: "A spacecraft propelled by light: photons transfer momentum."\r\n');
  });

  it('replaces a whole multi-line value: block scalars and unindented lists leave nothing behind', () => {
    const doc = '---\ntitle: X\nsummary: >\n  old line one\n\n  old line two\ntags:\n- a\n- b\nimage: x.svg\n---\n\nBody\n';
    expect(setFrontmatterField(doc, 'summary', 'New summary.')).toBe(
      '---\ntitle: X\nsummary: New summary.\ntags:\n- a\n- b\nimage: x.svg\n---\n\nBody\n',
    );
    expect(setFrontmatterField(doc, 'tags', ['x', 'y'])).toBe(
      '---\ntitle: X\nsummary: >\n  old line one\n\n  old line two\ntags: [x, y]\nimage: x.svg\n---\n\nBody\n',
    );
  });

  it('creates YAML frontmatter when missing', () => {
    const plain = '# Notes\n\nBody text.\n';
    const next = setFrontmatterField(plain, 'image', 'notes-icon.svg');
    expect(next).toBe('---\nimage: notes-icon.svg\n---\n\n# Notes\n\nBody text.\n');
  });

  it('inserts an SVG embed right under a clicked section heading or after a clicked paragraph', () => {
    const article = [
      '---',
      'layout: article',
      '---',
      '',
      '# Distributed Clocks',
      '',
      'Lead intro paragraph.',
      '',
      '## Lamport Timestamps',
      '',
      'First paragraph about logical counters.',
      '',
      'Second paragraph about causal ordering.',
      '',
      '## Vector Clocks',
      '',
      '```md',
      '## Lamport Timestamps',
      '```',
      '',
      'Tracks causality across nodes.',
      '',
    ].join('\n');

    // Right-clicking directly on the heading inserts directly below it.
    const underHeading = insertIntoArticlePart(
      article,
      { kind: 'section', sectionHeading: 'Lamport Timestamps', clickedHeading: true },
      '![Lamport Timestamps](lamport-icon.svg)',
    );
    expect(underHeading).toContain('## Lamport Timestamps\n\n![Lamport Timestamps](lamport-icon.svg)\n\nFirst paragraph');

    // Right-clicking the second paragraph inserts right after that paragraph.
    const afterParagraph = insertIntoArticlePart(
      article,
      {
        kind: 'section',
        sectionHeading: 'Lamport Timestamps',
        clickedHeading: false,
        blockText: 'Second paragraph about causal ordering.',
      },
      '![Lamport Timestamps](lamport-icon.svg)',
    );
    expect(afterParagraph).toContain(
      'Second paragraph about causal ordering.\n\n![Lamport Timestamps](lamport-icon.svg)\n\n## Vector Clocks',
    );

    // Clicking inside the second real section ignores the fenced code block heading.
    const vectorSection = insertIntoArticlePart(
      article,
      { kind: 'section', sectionHeading: 'Vector Clocks', blockText: 'Tracks causality across nodes.' },
      '![Vector Clocks](vector-icon.svg)',
    );
    expect(vectorSection).toContain('Tracks causality across nodes.\n\n![Vector Clocks](vector-icon.svg)\n');
  });

  it('inserts into the article lead cleanly', () => {
    const article = '---\nlayout: article\n---\n\n# Atlas\n\nOpening line.\n\n## Maps\n\nDetails.\n';
    const next = insertIntoArticlePart(article, { kind: 'lead', blockText: 'Opening line.' }, '![Atlas](atlas.svg)');
    expect(next).toContain('Opening line.\n\n![Atlas](atlas.svg)\n\n## Maps');
  });

  it('cleans tags, scalars, and markdown output from reasoning models', () => {
    expect(parseTagsOutput('<think>hmm</think>\n#Systems, Distributed Systems, local-first, #systems')).toEqual([
      'systems',
      'distributed-systems',
      'local-first',
    ]);
    expect(cleanScalarOutput('<think>draft</think>\n"A concise summary."')).toBe('A concise summary.');
    expect(cleanMarkdownOutput('<think>ok</think>\n```markdown\n> Key point\n```')).toBe('> Key point');
  });
});
