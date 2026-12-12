import { describe, expect, it } from 'vitest';
import { getConfig } from '../config';
import { tokensSchema } from '../config/schema';
import { compileTokens } from './compile';

describe('compileTokens', () => {
  it('turns base and theme tokens into CSS custom properties', () => {
    const css = compileTokens(getConfig().tokens);
    expect(css).toContain('--font-ui:');
    expect(css).toContain('--space-4: 16px;');
    expect(css.split(':root {')[1]?.split('}')[0]).toContain(`--color-bg: ${getConfig().tokens.themes.dark!.color!.bg};`);
    expect(css.split('[data-theme="light"]')[1]?.split('}')[0]).toContain(`--color-bg: ${getConfig().tokens.themes.light!.color!.bg};`);
  });

  it('a token override changes only the computed property', () => {
    const tokens = structuredClone(getConfig().tokens);
    tokens.themes.dark!.color!.accent = 'red';
    const css = compileTokens(tokensSchema.parse(tokens));
    expect(css).toMatch(/\[data-theme="dark"\] \{[^}]*--color-accent: red;/s);
  });
});
