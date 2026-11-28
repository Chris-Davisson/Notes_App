import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import { getConfig } from '../../src/shared/config';
import { BUDGET_ROWS, type BudgetRow } from '../../src/shared/config/schema';
import { evaluateRow } from './evaluate';
import type { ProbeContext, ProbeResult } from './probe';
import { PROBES } from './probes';

/**
 * `npm run bench`: launches the built app against bench/workspace, runs every
 * registered probe, and checks results against config/budgets.json.
 * Budgets are local gates on the reference machine (bench/README.md), not CI gates.
 */
async function main() {
  const workspace = join(process.cwd(), 'bench', 'workspace');
  if (!existsSync(workspace)) {
    console.error('bench/workspace is missing. Run `npm run bench:generate` first.');
    process.exit(2);
  }
  const budgets = getConfig().budgets;
  const results = new Map<BudgetRow, ProbeResult>();

  for (const probe of PROBES) {
    const { prepare } = probe;
    if (prepare) await launched(workspace, (ctx) => prepare.call(probe, ctx));
    results.set(probe.row, await launched(workspace, (ctx) => probe.run(ctx)));
  }

  let failed = 0;
  for (const row of BUDGET_ROWS) {
    const outcome = evaluateRow(row, budgets, results.get(row));
    if (outcome.status === 'fail') failed++;
    const label = outcome.status === 'not-measured' ? 'not yet measured' : outcome.status.toUpperCase();
    console.log(`${row.padEnd(24)} ${label.padEnd(18)} ${outcome.details.join('; ')}`);
  }
  process.exit(failed > 0 ? 1 : 0);
}

/** Launches the built app against the bench workspace, runs `step`, and closes the app. */
async function launched<T>(workspace: string, step: (ctx: ProbeContext) => Promise<T>): Promise<T> {
  const app = await electron.launch({ args: ['.', '--bench-workspace', workspace], env: { ...process.env, NODE_ENV: 'production' } });
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    return await step({ app, page, workspace });
  } finally {
    await app.close();
  }
}

void main();
