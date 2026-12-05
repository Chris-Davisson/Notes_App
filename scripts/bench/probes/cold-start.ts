import type { Layout } from '../../../src/contracts/pane-layout';
import type { WsPath } from '../../../src/contracts/paths';
import type { Probe } from '../probe';
import { pickNotes, waitForWorkspace } from './workspace-ui';

type Mark = [name: string, epochMs: number];

/** The session every coldStart restores: one note under 100 KB, in its default view, alone in one pane. */
const NOTE_BYTES = 100 * 1024;
const LAYOUT_KEY = 'pane.layout';
const PANE = 'bench-pane';
const TAB = 'bench-tab';

/** coldStart: process creation to tree visible and last pane rendered. Prints where the time went. */
export const coldStart: Probe = {
  row: 'coldStart',
  async prepare({ page }) {
    await waitForWorkspace(page);
    const [note] = await pickNotes(page, NOTE_BYTES, 1);
    if (!note) throw new Error('coldStart: the bench workspace has no note to restore');
    const { id } = (await page.evaluate('window.notesApi.invoke("access:getWorkspace")')) as { id: string };
    const layout: Layout = { root: { type: 'pane', id: PANE, tabs: [{ id: TAB, content: { type: 'file', path: note as WsPath, view: 'markdown' } }], active: TAB }, activePane: PANE, zen: false };
    await page.evaluate(`window.notesApi.invoke('appState:set', ${JSON.stringify(id)}, ${JSON.stringify(LAYOUT_KEY)}, ${JSON.stringify(layout)})`);
  },
  async run({ app, page }) {
    const created = await app.evaluate(() => process.getCreationTime() ?? Date.now());
    const ready = await waitForWorkspace(page);
    const [note] = await pickNotes(page, NOTE_BYTES, 1);
    const restored = (await page.evaluate(`document.querySelector('[data-testid="pane-ready"]')?.getAttribute('data-path') ?? null`)) as string | null;
    if (restored !== note) throw new Error(`coldStart restored ${restored ?? 'no file'}, not the prepared ${note}`);
    const mainMarks = await app.evaluate(() => performance.getEntriesByType('mark').map((m): Mark => [`main ${m.name}`, performance.timeOrigin + m.startTime]));
    const pageMarks = (await page.evaluate(
      `[['renderer navigation start', performance.timeOrigin], ...performance.getEntriesByType('mark').map((m) => ['renderer ' + m.name, performance.timeOrigin + m.startTime])]`,
    )) as Mark[];
    const marks = [...mainMarks, ...pageMarks].sort((a, b) => a[1] - b[1]);
    console.log(`coldStart breakdown (ms since process creation, restoring ${note}): ${marks.map(([n, t]) => `${n} ${Math.round(t - created)}`).join(', ')}, done ${ready - created}`);
    return { ms: ready - created };
  },
};
