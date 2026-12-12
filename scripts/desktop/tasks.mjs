import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** From a real selection to a task, a scoped preview, the exact source and back. */
export async function testTasks({ page, alpha, open, by, eventually }) {
  const source = 'Planning #1.page';
  const decision = 'Send the revised agenda';
  const text = JSON.stringify({
    nodes: [{ id: 'agenda', type: 'text', x: 48, y: 45, width: 340, height: 180, text: decision + '\nPrivate follow-up' }], edges: [],
  });
  const board = 'Project.kanban';
  const original = '---\nkanban-plugin: board\n---\n\n## Ideas\n\nPrivate board text\n\n## Next\n\n- [ ] Other task\n\n## Done\n\n**Complete**\n';
  const disk = (file) => readFile(join(alpha, file), 'utf8');
  await writeFile(join(alpha, source), text);
  await writeFile(join(alpha, board), original);
  await open(source);
  await by('page-column-text').click({ position: { x: 12, y: 9 } });
  const body = by('page-column').locator('textarea');
  await body.evaluate((el, end) => { el.focus(); el.setSelectionRange(0, end); }, decision.length);
  await by('make-task').click();
  assert.equal(await by('task-title').inputValue(), decision);
  await by('task-title').fill('Send agenda by Friday');
  await by('task-board').selectOption(board);
  await by('task-lane').selectOption({ label: 'Next' });
  if (process.env.NOTES_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.NOTES_TEST_SCREENSHOTS, 'task.png') });
  await by('task-submit').click();
  await by('task-created').waitFor();
  const edited = await disk(board);
  assert.ok(edited.includes('Send agenda by Friday\n\t[Source](./Planning%20%231.page#node=agenda)'));
  assert.equal(await disk(source), text);
  await by('task-preview').click();
  const preview = await by('bundle-preview').inputValue();
  assert.match(preview, /Send agenda by Friday/);
  assert.ok(preview.includes(decision));
  assert.doesNotMatch(preview, /Private|Other task/);
  await page.keyboard.press('Escape');
  await by('task-open').click();
  const linked = page.locator('[data-testid="kanban-card"].is-search-match');
  await linked.waitFor();
  assert.match(await linked.innerText(), /Send agenda by Friday/);
  await linked.getByTestId('kanban-card-link').click();
  await page.locator('[data-node-id="agenda"].is-selected').waitFor();
  await by('make-task').click();
  await by('linked-task').filter({ hasText: 'Send agenda by Friday' }).click();
  await linked.waitFor();
  await by('task-undo').click();
  await eventually(async () => assert.equal(await disk(board), original));
  const recent = by('recent-operations');
  await recent.getByRole('button', { name: /Recent Operations/ }).click();
  await recent.getByRole('button', { name: 'Redo', exact: true }).first().click();
  await eventually(async () => assert.equal(await disk(board), edited));
  assert.equal(await disk(source), text);
  await recent.getByRole('button', { name: /Recent Operations/ }).click();

  await open('Agenda.md');
  const editor = by('md-content');
  await editor.focus();
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press(mod + '+Alt+k');
  assert.equal(await by('task-title').inputValue(), 'A project plan for the team');
  await by('task-board').selectOption({ label: '+ New board' });
  await by('task-board-name').fill('Action list');
  await by('task-submit').click();
  await by('task-created').waitFor();
  assert.match(await disk('Action list.kanban'), /\[Source\]\(\.\/Agenda\.md#L4\)/);
  await by('task-open').click();
  await linked.getByTestId('kanban-card-link').click();
  await editor.waitFor();
  await eventually(async () => assert.equal(await editor.evaluate((el) => {
    const node = el.ownerDocument.getSelection()?.anchorNode;
    return (node instanceof Element ? node : node?.parentElement)?.closest('.cm-line')?.textContent;
  }), 'A project plan for the team'));
  await page.getByRole('button', { name: 'Dismiss task confirmation' }).click();
  console.log('OK  Page selection, scoped task preview, two-way navigation, undo, redo and Markdown keyboard capture');
}
