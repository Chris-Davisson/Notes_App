import { getConfig } from '../shared/config';

/**
 * Token values for code that needs numbers or strings rather than CSS custom
 * properties (the virtualizer's row height, Monaco's theme). Reads the same
 * config/tokens.json the CSS is compiled from.
 */
export function baseToken(group: string, key: string): string {
  const value = getConfig().tokens.base[group]?.[key];
  if (value === undefined) throw new Error(`Missing token base.${group}.${key}`);
  return String(value);
}

export function themeToken(group: string, key: string): string {
  const { defaultTheme, themes } = getConfig().tokens;
  const value = themes[defaultTheme]?.[group]?.[key];
  if (value === undefined) throw new Error(`Missing token ${defaultTheme}.${group}.${key}`);
  return String(value);
}

/** A length token as a number of CSS pixels. */
export function lengthToken(group: string, key: string): number {
  return Number.parseFloat(baseToken(group, key));
}
