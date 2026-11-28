import { describe, expect, it } from 'vitest';
import { createIgnoreMatcher } from '.';

describe('ignore matcher', () => {
  const ignored = createIgnoreMatcher(['.git', 'node_modules', 'dist-*', '__pycache__']);
  it.each(['.git', '.git/config', 'a/node_modules/x.js', 'dist-win/app.exe', 'src/__pycache__/m.pyc'])('ignores %s', (p) => {
    expect(ignored(p)).toBe(true);
  });
  it.each(['notes/git.md', 'distro/a.md', 'my.git.md', 'dist/a.md'])('keeps %s', (p) => {
    expect(ignored(p)).toBe(false);
  });
});
