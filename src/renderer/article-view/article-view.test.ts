import { describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { buildArticle } from './build';

const path = 'Oceans/Tidal Bore.md' as WsPath;

describe('buildArticle', () => {
  it('takes the title from a leading # heading, and splits the lead from the sections', () => {
    const a = buildArticle('---\nlayout: article\ntype: wave\n---\n\n# Tidal Bore\n\nA **bore** is a wave.\n\n## Formation\n\nText.\n\n### Detail\n\n#### Deep\n\n## See also\n', path);
    expect(a.title).toBe('Tidal Bore');
    expect(a.lead.trim()).toBe('A **bore** is a wave.');
    expect(a.rest.startsWith('## Formation')).toBe(true);
    expect(a.sections).toEqual([
      { depth: 2, text: 'Formation' },
      { depth: 3, text: 'Detail' },
      { depth: 2, text: 'See also' },
    ]);
    expect(a.head.facts).toMatchObject([{ key: 'type', value: 'wave' }]);
  });

  it('prefers the title property, keeps a non-leading # heading, and falls back to the file name', () => {
    const titled = buildArticle('---\ntitle: Bore\n---\nLead.\n\n# Part one\n', path);
    expect(titled.title).toBe('Bore');
    expect(titled.lead.trim()).toBe('Lead.');
    expect(titled.sections).toEqual([{ depth: 1, text: 'Part one' }]);
    expect(buildArticle('Just text.', path).title).toBe('Tidal Bore');
    expect(buildArticle('# [[Tides|Tidal]] notes\n', path).title).toBe('Tidal notes');
  });

  it('includes the first section when the title comes from the properties', () => {
    const a = buildArticle('---\ntitle: Rivers\n---\n## First\n\n## Next', path);
    expect(a.lead).toBe('');
    expect(a.sections.map((s) => s.text)).toEqual(['First', 'Next']);
    expect(a.rest.startsWith('## First')).toBe(true);
  });

  it('keeps reference definitions working on both sides of the split', () => {
    const a = buildArticle('See [the map][m].\n\n## Next\n\nAnd [again][m].\n\n[m]: ./Map.canvas\n', path);
    expect(a.lead).toContain('[m]: ./Map.canvas');
    expect(a.rest).toContain('[m]: ./Map.canvas');
  });
});
