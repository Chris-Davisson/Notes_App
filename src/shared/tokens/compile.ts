import type { TokensConfig } from '../config/schema';

/**
 * Compiles design tokens to CSS custom properties: `base.font.ui` → `--font-ui`,
 * `themes.dark.color.bg` → `--color-bg` under `[data-theme="dark"]`.
 * The default theme is also emitted on `:root`, so the app renders before a theme is chosen.
 */
export function tokenVarName(group: string, key: string): string {
  return `--${group}-${key}`;
}

function declarations(section: Record<string, Record<string, string | number>>): string[] {
  return Object.entries(section).flatMap(([group, values]) =>
    Object.entries(values).map(([key, value]) => `  ${tokenVarName(group, key)}: ${value};`),
  );
}

export function compileTokens(tokens: TokensConfig): string {
  const def = tokens.themes[tokens.defaultTheme];
  if (!def) throw new Error(`defaultTheme "${tokens.defaultTheme}" is not defined`);
  const blocks = [
    `:root {\n${[...declarations(tokens.base), ...declarations(def)].join('\n')}\n}`,
    ...Object.entries(tokens.themes).map(
      ([name, theme]) => `[data-theme="${name}"] {\n${declarations(theme).join('\n')}\n}`,
    ),
  ];
  return `/* Generated from config/tokens.json by scripts/build-tokens.ts. Do not edit. */\n${blocks.join('\n\n')}\n`;
}
