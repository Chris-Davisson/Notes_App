import { describe, expect, it } from 'vitest';
import { externalUrl } from './external';

describe('links leaving the app', () => {
  it.each(['https://example.com/a?b=1#c', 'http://localhost:3000/', 'mailto:someone@example.com'])('opens %s', (url) => {
    expect(externalUrl(url)).toBe(new URL(url).href);
  });

  it.each(['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:privacy', 'canvas-file://ws/a.png', './note.md', 'https://', '', 42, null])(
    'refuses %j',
    (url) => {
      expect(externalUrl(url)).toBeNull();
    },
  );
});
