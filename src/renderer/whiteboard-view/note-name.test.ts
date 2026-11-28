import { describe, expect, it } from 'vitest';
import { noteName } from './note-name';

describe('noteName', () => {
  it('takes the first line with text, without Markdown markers or unsafe characters', () => {
    expect(noteName('\n\n# Plan: Q3 / Q4 *draft*\nbody')).toBe('Plan Q3 Q4 draft');
    expect(noteName('- [ ] Call the vendor?')).toBe('Call the vendor');
    expect(noteName('> quoted [link](x.md)')).toBe('quoted link(x.md)');
    expect(noteName('Ends with dots...')).toBe('Ends with dots');
  });

  it('falls back to Untitled and avoids reserved Windows names', () => {
    expect(noteName('  \n ')).toBe('Untitled');
    expect(noteName('***')).toBe('Untitled');
    expect(noteName('CON')).toBe('CON note');
    expect(noteName('x'.repeat(200))).toHaveLength(80);
  });
});
