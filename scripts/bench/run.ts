import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import { getConfig } from '../../src/shared/config';
import { BUDGET_ROWS, type BudgetRow } from '../../src/shared/config/schema';
import { evaluateRow } from './evaluate';
import { generateBench } from './generate';
import type { ProbeContext, ProbeResult } from './probe';
import { PROBES } from './probes';

/**
 * `npm run bench`: launches the built app against a fresh fixture, runs every
 * registered probe, and checks results against config/budgets.json.
 * Budgets are local gates on the reference machine (bench/README.md), not CI gates.
 */
async function main() {
  const budgets = getConfig().budgets;
  const results = new Map<BudgetRow, ProbeResult>();

  // Preserve the prepared session between probes without touching the user's
  // layout, preferences, History or the generated notes when a probe fails.
  const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-bench-'));
  const profile = join(root, 'profile');
  const workspace = join(root, 'workspace');
  try {
    await mkdir(profile);
    generateBench(workspace);
    for (const probe of PROBES) {
      const { prepare } = probe;
      if (prepare) await launched(workspace, profile, (ctx) => prepare.call(probe, ctx));
      results.set(probe.row, await launched(workspace, profile, (ctx) => probe.run(ctx)));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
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
async function launched<T>(workspace: string, profile: string, step: (ctx: ProbeContext) => Promise<T>): Promise<T> {
  const app = await electron.launch({ args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace], env: { ...process.env, NOTES_TEST_PROFILE: profile, NODE_ENV: 'production' } });
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    return await step({ app, page, workspace });
  } finally {
    await app.close();
  }
}

void main();
