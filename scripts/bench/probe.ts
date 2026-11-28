import type { ElectronApplication, Page } from 'playwright';
import type { BudgetRow } from '../../src/shared/config/schema';

/** One measurement. The phase that owns a budget row adds its probe to `probes/index.ts`. */
export interface ProbeContext {
  app: ElectronApplication;
  page: Page;
  workspace: string;
}

/** Measured values keyed by limit metric (ms, fps, frameMs, cpuPercent, bytes). */
export type ProbeResult = Partial<Record<'ms' | 'fps' | 'frameMs' | 'cpuPercent' | 'bytes', number>>;

export interface Probe {
  row: BudgetRow;
  /** Runs in a launch of its own before `run`'s, to set up the state the measured launch starts from. */
  prepare?(ctx: ProbeContext): Promise<void>;
  run(ctx: ProbeContext): Promise<ProbeResult>;
}
