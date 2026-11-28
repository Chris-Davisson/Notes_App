import { describe, expect, it } from 'vitest';
import behaviorJson from '../../../config/behavior.json';
import budgetsJson from '../../../config/budgets.json';
import tokensJson from '../../../config/tokens.json';
import { ConfigError, behavior, getConfig, parseConfig } from '.';
import { BUDGET_ROWS } from './schema';

const raw = { behavior: behaviorJson, budgets: budgetsJson, tokens: tokensJson };

describe('config accessor', () => {
  it('loads every file and returns each behavior key with its declared type', () => {
    const config = getConfig();
    for (const [key, value] of Object.entries(behaviorJson)) {
      expect(behavior(key as keyof typeof behaviorJson)).toEqual(value);
    }
    expect(Array.isArray(config.behavior.watcherIgnoreGlobs)).toBe(true);
    expect(typeof config.behavior.autosaveDebounceMs).toBe('number');
  });

  it('defines every budget row', () => {
    expect(Object.keys(getConfig().budgets).sort()).toEqual([...BUDGET_ROWS].sort());
  });

  it('rejects a missing behavior key', () => {
    const { autosaveDebounceMs: _omit, ...rest } = behaviorJson;
    expect(() => parseConfig({ ...raw, behavior: rest })).toThrow(ConfigError);
    expect(() => parseConfig({ ...raw, behavior: rest })).toThrow(/autosaveDebounceMs/);
  });

  it('rejects a mistyped behavior key', () => {
    expect(() => parseConfig({ ...raw, behavior: { ...behaviorJson, autosaveDebounceMs: '500' } })).toThrow(/autosaveDebounceMs/);
  });

  it('rejects an unknown behavior key', () => {
    expect(() => parseConfig({ ...raw, behavior: { ...behaviorJson, autosaveDelay: 1 } })).toThrow(ConfigError);
  });

  it('rejects a theme that does not define the default theme tokens', () => {
    const tokens = structuredClone(tokensJson) as { themes: Record<string, { color: Record<string, string> }> };
    delete tokens.themes.light!.color.bg;
    expect(() => parseConfig({ ...raw, tokens })).toThrow(/light/);
  });
});
