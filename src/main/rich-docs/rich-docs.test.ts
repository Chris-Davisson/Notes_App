import { describe, expect, it } from 'vitest';
import { markdownToRichDoc, richDocToMarkdown } from './index';
import { readZip, writeZip } from './zip';

const SAMPLE = `# Title

Some **bold**, *italic*, ~~gone~~ and \`code\` with a [link](https://example.com).\\
Second line.

## Lists

- one
- two
  - nested
- three

1. first
2. second

> A quote

\`\`\`
const x = 1;
  indented
\`\`\`

---

| Name | Value |
| ---- | ----- |
| a    | 1     |
| b    | 2     |
`;

describe('rich documents', () => {
  for (const format of ['docx', 'rtf'] as const) {
    it(`${format}: Markdown survives a write and a read`, () => {
      const bytes = markdownToRichDoc(format, SAMPLE, null);
      expect(richDocToMarkdown(format, bytes)).toBe(SAMPLE);
    });

    it(`${format}: writing what was read changes nothing`, () => {
      const once = richDocToMarkdown(format, markdownToRichDoc(format, SAMPLE, null))!;
      const twice = richDocToMarkdown(format, markdownToRichDoc(format, once, null))!;
      expect(twice).toBe(once);
    });

    it(`${format}: an empty file is an empty document`, () => {
      expect(richDocToMarkdown(format, new Uint8Array())).toBe('');
    });

    it(`${format}: non-ASCII text`, () => {
      const md = 'Café — “quoted” 日本語 😀\n';
      expect(richDocToMarkdown(format, markdownToRichDoc(format, md, null))).toBe(md);
    });
  }

  it('docx: rewriting keeps the rest of the package', () => {
    const first = markdownToRichDoc('docx', '# Hi\n', null);
    const entries = readZip(first)!;
    entries.push({ path: 'word/theme/theme1.xml', data: new TextEncoder().encode('<theme/>') });
    const withTheme = writeZip(entries);
    const next = markdownToRichDoc('docx', '# Hi\n\nMore\n', withTheme);
    const paths = readZip(next)!.map((e) => e.path);
    expect(paths).toContain('word/theme/theme1.xml');
    expect(richDocToMarkdown('docx', next)).toBe('# Hi\n\nMore\n');
  });

  it('rejects bytes of another format', () => {
    expect(richDocToMarkdown('docx', new TextEncoder().encode('not a zip'))).toBeNull();
    expect(richDocToMarkdown('rtf', new TextEncoder().encode('plain'))).toBeNull();
  });
});
