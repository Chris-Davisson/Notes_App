import { describe, expect, it } from 'vitest';
import { getConfig } from '../config';
import { tokensSchema } from '../config/schema';
import { compileTokens } from './compile';

describe('compileTokens', () => {
  it('turns base and theme tokens into CSS custom properties', () => {
    const css = compileTokens(getConfig().tokens);
    expect(css).toContain('--font-ui:');
    expect(css).toContain('--space-4: 16px;');
    expect(css).toMatch(/:root \{[^}]*--color-bg: #090d16;/s);
    expect(css).toMatch(/\[data-theme="light"\] \{[^}]*--color-bg: #f8fafc;/s);
  });

  it('a token override changes only the computed property', () => {
    const tokens = structuredClone(getConfig().tokens);
    tokens.themes.dark!.color!.accent = 'red';
    const css = compileTokens(tokensSchema.parse(tokens));
    expect(css).toMatch(/\[data-theme="dark"\] \{[^}]*--color-accent: red;/s);
  });
});
