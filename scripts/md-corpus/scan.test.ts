import { describe, expect, it } from 'vitest';
import { extractLinks } from '../../src/shared/md-bridge/links';
import { scanMarkdown } from '../../src/shared/references/scan';
import { corpusFiles } from './corpus';

/**
 * The reference index scans notes with a fast scanner instead of md-bridge
 * (VISION Clarification 7). It may find too much, never too little: every
 * relative link md-bridge locates must also be found, at the same place.
 */
describe('fast Markdown reference scanner over the corpus', () => {
  it.each(corpusFiles().map((f) => [f.name, f.text] as const))('%s', (_name, text) => {
    const scanned = new Set(scanMarkdown(text).map((r) => `${r.range.start}:${r.raw}`));
    for (const link of extractLinks(text)) {
      // `[[#heading]]` names no file.
      if (!link.targetRange || !link.target) continue;
      expect(scanned).toContain(`${link.targetRange.start}:${link.target}`);
    }
  });
});
