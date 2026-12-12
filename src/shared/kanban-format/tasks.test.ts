import { describe, expect, it } from 'vitest';
import type { AddTaskRequest, TaskAnchor } from '../../contracts/operation-stack';
import { resolveLinkTarget } from '../references/resolve';
import { scanMarkdown } from '../references/scan';
import { toWsPath } from '../workspace-path';
import { parseKanban } from '.';
import { insertLinkedTask, isTaskBoard, linkedTasks, sourceAnchor, TASK_BOARD } from './tasks';

const request: AddTaskRequest = {
  source: toWsPath('Notes/Plan (v2) #1%.md'), anchor: { kind: 'line', line: 42 },
  board: toWsPath('Planning/Tasks.kanban'), lane: 0, version: null, title: '  Check rollout  ',
};

describe('linked tasks', () => {
  it('creates a single card with an indexable relative link and a one-based source line', () => {
    const { text, task } = insertLinkedTask(request, null);
    expect(task).toMatchObject({ title: 'Check rollout', lane: 'To Do', checked: false });
    expect(text.split('\n')[task.line - 1]).toBe('- [ ] Check rollout');
    expect(scanMarkdown(text)).toMatchObject([{ kind: 'mdLink', raw: task.raw }]);
    expect(resolveLinkTarget(request.board, task.raw)).toBe(request.source);
    expect(sourceAnchor(task.raw)).toEqual(request.anchor);
    expect(linkedTasks(request.board, parseKanban(text), new Set([task.raw]))).toEqual([task]);
  });

  it.each<TaskAnchor>([{ kind: 'page' }, { kind: 'node', id: 'column (a)/東京#%&?' }])('round-trips a $kind anchor', (anchor) => {
    const source = toWsPath('Planning/Weekly.page');
    const { task, text } = insertLinkedTask({ ...request, anchor, source }, null);
    expect(scanMarkdown(text)[0]?.raw).toBe(task.raw);
    expect(resolveLinkTarget(request.board, task.raw)).toBe(source);
    expect(sourceAnchor(task.raw)).toEqual(anchor);
  });

  it('preserves existing Obsidian Markdown and honors prepend, CRLF and WIP headings', () => {
    const board = toWsPath('Planning/Team.md');
    const before = [
      '\uFEFF---', 'kanban-plugin: board', 'tags: [team]', '---', '# Sprint', '## Backlog (3)', '',
      '* [X] Existing   ', '  Details', '', '%% kanban:settings', '```json', '{"new-card-insertion-method":"prepend"}', '```', '%%',
    ].join('\r\n');
    expect(isTaskBoard(board, before)).toBe(true);
    const { text, task } = insertLinkedTask({ ...request, board }, before);
    expect(task).toMatchObject({ line: 8, lane: 'Backlog' });
    expect(text).toBe(before.replace('* [X]', `- [ ] Check rollout\r\n\t[Source](${task.raw})\r\n* [X]`));
  });

  it('recognizes live Markdown links, skipping code and images referring to the same destination', () => {
    const raw = './Plan.md#L8';
    const other = './A (2).md#L4';
    const model = parseKanban([
      '## Work', `- [ ] Example \`[Source](${raw})\``, `- [ ] ![Image](${raw})`,
      '- [ ] Real', `  [Source](<${other}> "source")`, '***', '## Archive', '- [X] Archived', `  [Source](${raw})`,
    ].join('\n'));
    expect(linkedTasks(request.board, model, new Set([raw, other]))).toEqual([
      { board: request.board, title: 'Real', checked: false, lane: 'Work', raw: other, line: 4 },
      { board: request.board, title: 'Archived', checked: true, lane: 'Archive', raw, line: 8 },
    ]);
  });

  it('uses the captured source when a title also links to another line in that note', () => {
    const other = './Note.md#L2';
    const { task, text } = insertLinkedTask({
      ...request, source: toWsPath('Planning/Note.md'), title: `Compare with [previous plan](${other})`,
    }, null);
    expect(linkedTasks(request.board, parseKanban(text), new Set([other, task.raw]))).toEqual([task]);
  });

  it('refuses to duplicate a linked task after it moves, is completed or gains notes', () => {
    const { text, task } = insertLinkedTask(request, null);
    const archived = `${TASK_BOARD}***\n## Archive\n- [x] ${task.title}\n  [Source](${task.raw})\n  Followed up.\n`;
    expect(() => insertLinkedTask({ ...request, lane: 1 }, text)).toThrow(/already linked/);
    expect(() => insertLinkedTask(request, archived)).toThrow(/already linked/);
  });

  it('rejects invalid sources, completed lists, multiline titles and Markdown that would swallow the card', () => {
    expect(() => insertLinkedTask({ ...request, anchor: { kind: 'line', line: 0 } }, null)).toThrow();
    expect(() => insertLinkedTask({ ...request, source: toWsPath('Plan.page') }, null)).toThrow();
    expect(() => insertLinkedTask({ ...request, lane: 2 }, null)).toThrow(/open list/);
    expect(() => insertLinkedTask({ ...request, title: 'Task\n## New list' }, null)).toThrow(/single-line/);
    expect(() => insertLinkedTask(request, '## Work\n```md\n')).toThrow(/could not preserve/);
    expect(() => insertLinkedTask({ ...request, board: toWsPath('Work.md') }, '## Work\n')).toThrow(/Kanban board/);
    for (const suffix of ['#L-1', '#L0', '#L9007199254740992', '#node=', '#node=%GG', '#Heading']) {
      expect(sourceAnchor('note.md' + suffix)).toBeNull();
    }
  });
});
