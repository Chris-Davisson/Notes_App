import type { BudgetsConfig, BudgetRow } from '../../src/shared/config/schema';
import type { ProbeResult } from './probe';

export type RowOutcome =
  | { row: BudgetRow; status: 'pass' | 'fail'; details: string[] }
  | { row: BudgetRow; status: 'not-measured'; details: [] };

export function evaluateRow(row: BudgetRow, budgets: BudgetsConfig, result: ProbeResult | undefined): RowOutcome {
  if (!result) return { row, status: 'not-measured', details: [] };
  const details: string[] = [];
  let pass = true;
  for (const [metric, limit] of Object.entries(budgets[row].limits)) {
    const value = result[metric as keyof ProbeResult];
    if (value === undefined) {
      pass = false;
      details.push(`${metric}: probe returned no value`);
      continue;
    }
    const okMin = limit.min === undefined || value >= limit.min;
    const okMax = limit.max === undefined || value <= limit.max;
    if (!okMin || !okMax) pass = false;
    const bound = [limit.min !== undefined ? `≥ ${limit.min}` : '', limit.max !== undefined ? `≤ ${limit.max}` : ''].filter(Boolean).join(', ');
    details.push(`${metric} ${value.toFixed(2)} (${bound})`);
  }
  return { row, status: pass ? 'pass' : 'fail', details };
}
