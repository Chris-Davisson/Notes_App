import behaviorJson from '../../../config/behavior.json';
import budgetsJson from '../../../config/budgets.json';
import tokensJson from '../../../config/tokens.json';
import { behaviorSchema, budgetsSchema, tokensSchema, type BehaviorConfig, type BudgetsConfig, type TokensConfig } from './schema';

/**
 * The one typed config accessor. Validates on first use and throws with every
 * problem listed, so a missing or mistyped key fails at startup, not mid-session.
 */
export class ConfigError extends Error {
  constructor(file: string, issues: string[]) {
    super(`Invalid config/${file}:\n  ${issues.join('\n  ')}`);
    this.name = 'ConfigError';
  }
}

export interface AppConfig {
  behavior: BehaviorConfig;
  budgets: BudgetsConfig;
  tokens: TokensConfig;
}

function parse<T>(file: string, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ConfigError(file, result.error.issues.map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`));
  }
  return result.data;
}

export function parseConfig(raw: { behavior: unknown; budgets: unknown; tokens: unknown }): AppConfig {
  return {
    behavior: parse('behavior.json', behaviorSchema, raw.behavior),
    budgets: parse('budgets.json', budgetsSchema, raw.budgets),
    tokens: parse('tokens.json', tokensSchema, raw.tokens),
  };
}

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  cached ??= Object.freeze(parseConfig({ behavior: behaviorJson, budgets: budgetsJson, tokens: tokensJson })) as AppConfig;
  return cached;
}

export function behavior<K extends keyof BehaviorConfig>(key: K): BehaviorConfig[K] {
  return getConfig().behavior[key];
}
