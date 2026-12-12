import { describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { resolveLinkTarget } from '../references/resolve';
import {
  addCard,
  addLane,
  archiveCard,
  archiveLaneCards,
  dueDateStatus,
  deleteLane,
  extractedNoteLink,
  prepareKanbanDraft,
  renameLane,
  updateCard,
  EMPTY_KANBAN,
  extractCardMeta,
  isObsidianKanbanMarkdown,
  moveCard,
  moveLane,
  parseKanban,
  restoreArchivedCard,
  serializeKanban,
  setCardDueDate,
  sortLaneCards,
  toggleLaneComplete,
} from '.';

describe('Obsidian Kanban Markdown format', () => {
  it('detects Obsidian kanban frontmatter and round-trips lanes, Complete markers, cards, multi-line bodies, archive, and settings', () => {
    const md = `---

kanban-plugin: board

---

## To Do (3)

- [ ] Build parser @{2026-12-20} @@{14:00} #core [[Spec]]
\tHandle indented notes
- [ ] Add drag and drop #ui

## Done

**Complete**
- [x] Ship inline web

***

## Archive

- [x] Old task

%% kanban:settings
\`\`\`
{"kanban-plugin":"board","lane-width":280,"show-checkboxes":true}
\`\`\`
%%
`;

    expect(isObsidianKanbanMarkdown(md)).toBe(true);
    expect(isObsidianKanbanMarkdown('# Regular note\n\n- [ ] task')).toBe(false);

    const board = parseKanban(md);
    expect(board.lanes).toHaveLength(2);
    expect(board.lanes[0]!.title).toBe('To Do');
    expect(board.lanes[0]!.wipLimit).toBe(3);
    expect(board.lanes[0]!.cards).toHaveLength(2);
    expect(board.lanes[0]!.cards[0]!.text).toBe('Build parser @{2026-12-20} @@{14:00} #core [[Spec]]\nHandle indented notes');
    expect(board.lanes[1]!.complete).toBe(true);
    expect(board.lanes[1]!.cards[0]!.checked).toBe(true);
    expect(board.archive).toHaveLength(1);
    expect(board.settings['lane-width']).toBe(280);

    const out = serializeKanban(board);
    const reparsed = parseKanban(out);
    expect(reparsed.lanes.map((l) => ({ title: l.title, wipLimit: l.wipLimit, complete: l.complete, cards: l.cards.map((c) => [c.checked, c.text]) }))).toEqual(
      board.lanes.map((l) => ({ title: l.title, wipLimit: l.wipLimit, complete: l.complete, cards: l.cards.map((c) => [c.checked, c.text]) })),
    );
    expect(reparsed.archive.map((c) => c.text)).toEqual(['Old task']);
    expect(reparsed.settings['lane-width']).toBe(280);
  });

  it('extracts tags, due dates, links, and updates due dates cleanly', () => {
    const meta = extractCardMeta('Ship release @{2026-12-15} @@{09:30} #launch #v2 [[Roadmap|Plan]] [docs](README.md)\nExtra line');
    expect(meta.cleanTitle).toBe('Ship release [[Roadmap|Plan]] [docs](README.md)');
    expect(meta.body).toBe('Extra line');
    expect(meta.tags).toEqual(['launch', 'v2']);
    expect(meta.dueDate).toBe('2026-12-15');
    expect(meta.dueTime).toBe('09:30');
    expect(meta.links).toHaveLength(2);

    expect(dueDateStatus('2026-12-09', '2026-12-10')).toBe('overdue');
    expect(dueDateStatus('2026-12-10', '2026-12-10')).toBe('today');
    expect(dueDateStatus('2026-12-15', '2026-12-10')).toBe('upcoming');

    expect(setCardDueDate('Write tests', '2026-12-22')).toBe('Write tests @{2026-12-22}');
    expect(setCardDueDate('Write tests @{2026-12-22}', '2026-12-30')).toBe('Write tests @{2026-12-30}');
    expect(setCardDueDate('Write tests @{2026-12-22}', null)).toBe('Write tests');
  });

  it('supports adding, moving, auto-completing, sorting, archiving, and restoring cards & lanes', () => {
    let b = parseKanban(EMPTY_KANBAN);
    expect(b.lanes.map((l) => l.title)).toEqual(['To Do', 'In Progress', 'Done']);
    const todoId = b.lanes[0]!.id;
    const doneId = b.lanes[2]!.id;

    b = addCard(b, todoId, 'Second @{2026-12-11}');
    b = addCard(b, todoId, 'Alpha @{2026-12-09}');
    b = sortLaneCards(b, todoId, 'dueDate');
    expect(b.lanes[0]!.cards[0]!.text).toContain('Alpha');

    // Moving a card into the **Complete** lane automatically checks it off
    const cardId = b.lanes[0]!.cards[0]!.id;
    b = moveCard(b, todoId, cardId, doneId, 0);
    expect(b.lanes[2]!.cards[0]!.checked).toBe(true);

    // Archiving completed cards moves them to Archive, and restore brings them back
    b = archiveLaneCards(b, doneId, true);
    expect(b.lanes[2]!.cards).toHaveLength(0);
    expect(b.archive).toHaveLength(1);
    b = restoreArchivedCard(b, b.archive[0]!.id, todoId);
    expect(b.archive).toHaveLength(0);
    expect(b.lanes[0]!.cards.some((c) => c.text.includes('Alpha'))).toBe(true);

    // Add, reorder, and toggle complete on lanes
    b = addLane(b, 'Backlog', 0);
    expect(b.lanes[0]!.title).toBe('Backlog');
    b = moveLane(b, 0, 1);
    expect(b.lanes[1]!.title).toBe('Backlog');
    b = toggleLaneComplete(b, b.lanes[1]!.id);
    expect(b.lanes[1]!.complete).toBe(true);
    b = archiveCard(b, todoId, b.lanes[0]!.cards[0]!.id);
    expect(b.archive).toHaveLength(1);
  });
});

describe('Kanban source preservation', () => {
  it.each([
    ['## Todo\n\n*  [X]\tDo it  \n', '[X]', '[ ]'],
    ['\uFEFF---\r\nkanban-plugin: board\r\nextra: true\r\n---\r\n\r\n## Backlog (02)  \n+\t[ ]   Write\r\n  Body\n\r\n  Second\r\n\r\nProse.  ', '[ ]', '[x]'],
    ['## Todo\nA note\n\n- [ ] One\n\n<!-- keep -->\n## Done\n**COMPLETE**\n\n%% kanban:settings\n```json\n{ "lane-width": 320, "other": true }\n```\n%%', '[ ]', '[x]'],
    ['## Todo\n- [ ] One\n\n%% kanban:settings\n```\ninvalid JSON\n```\n%%\n', '[ ]', '[x]'],
    ['## List\n- [ ] One\n\n***\n\n## Archive\n* [X] Earlier\n  Body\n\n  End', '[ ]', '[x]'],
  ])('changes only the checkbox marker in %j', (text, before, after) => {
    const board = parseKanban(text);
    expect(serializeKanban(board)).toBe(text);
    const lane = board.lanes[0]!;
    const card = lane.cards[0]!;
    const changed = updateCard(board, lane.id, card.id, { checked: !card.checked });
    expect(serializeKanban(changed)).toBe(text.replace(before, after));
  });

  it('does not inject YAML or settings for a plain board or rewrite neighbouring bullets', () => {
    const board = parseKanban('## List\n+ plain\n* adjacent');
    const lane = board.lanes[0]!;
    expect(serializeKanban(updateCard(board, lane.id, lane.cards[0]!.id, { checked: true }))).toBe('## List\n+ [x] plain\n* adjacent');
  });

  it('preserves multiple paragraphs, blank lines and nested indentation through edit, archive and restore', () => {
    let board = parseKanban('## A\r\n- [ ] Title\r\n  Detail\r\n\r\n  More\r\n    Nested\r\n');
    expect(board.lanes[0]!.cards[0]!.text).toBe('Title\nDetail\n\nMore\n  Nested');
    const updated = 'Title\nFirst\n\nSecond\n\n\n  Indented';
    const lane = board.lanes[0]!;
    board = parseKanban(serializeKanban(updateCard(board, lane.id, lane.cards[0]!.id, { text: updated })));
    expect(board.lanes[0]!.cards[0]!.text).toBe(updated);
    board = parseKanban(serializeKanban(archiveCard(board, board.lanes[0]!.id, board.lanes[0]!.cards[0]!.id)));
    expect(board.archive[0]!.text).toBe(updated);
    board = parseKanban(serializeKanban(restoreArchivedCard(board, board.archive[0]!.id)));
    expect(board.lanes[0]!.cards[0]!.text).toBe(updated);
  });

  it('retains unmodeled Markdown through moves and blocks list deletion or settings replacement that would lose it', () => {
    const extra = 'Prose\n\n```md\n## Example\n- [ ] Code sample\n```\n';
    const invalid = '%% kanban:settings\n```\nnot json\n```\n%%\n';
    const board = parseKanban(`## Todo\n${extra}- [ ] Real card\n## Done\n**Complete**\n${invalid}`);
    const [first, done] = board.lanes;
    expect(board.lanes).toHaveLength(2);
    expect(first!.cards).toHaveLength(1);
    const moved = moveCard(board, first!.id, first!.cards[0]!.id, done!.id, 0);
    const text = serializeKanban(moved);
    expect(text).toContain(extra);
    expect(text).toContain('- [x] Real card');
    expect(text.endsWith(invalid)).toBe(true);
    expect(() => serializeKanban(deleteLane(board, first!.id))).toThrow(/Markdown/);
    expect(() => serializeKanban({ ...board, settings: { 'lane-width': 300 } })).toThrow(/Markdown/);
  });

  it('keeps empty lanes, settings and raw whitespace during a list rename', () => {
    const original = '##   First  \r\n\r\n## Second\r\n\r\n%% kanban:settings\r\n```json\r\n{ "lane-width": 300 }\r\n```\r\n%%';
    const board = parseKanban(original);
    expect(board.settings['lane-width']).toBe(300);
    expect(serializeKanban(renameLane(board, board.lanes[0]!.id, 'Last'))).toBe(original.replace('First', 'Last'));
    const changed = serializeKanban({ ...board, settings: { ...board.settings, 'lane-width': 400 } });
    expect(parseKanban(changed).settings['lane-width']).toBe(400);
    expect(changed.match(/kanban:settings/g)).toHaveLength(1);
  });

  it('holds stale edits on the original snapshot even when another pane inserted an identical card', () => {
    const original = '## Todo\n- [ ] Task\n- [ ] Task\n';
    const board = parseKanban(original);
    const edit = { kind: 'editCard' as const, laneIdx: 0, cardIdx: 1, board, draft: 'Edited\n\nDetail' };
    const expected = '## Todo\n- [ ] Task\n- [ ] Edited\n\t\n\tDetail\n';
    expect(prepareKanbanDraft(edit, original)).toEqual({ stale: false, text: expected });
    expect(prepareKanbanDraft(edit, original + '- [ ] Task\n')).toEqual({ stale: true, text: expected });
    expect(prepareKanbanDraft(edit, undefined)).toEqual({ stale: true, text: expected });
    expect(prepareKanbanDraft({ ...edit, draft: 'Task' }, original)).toBeNull();
    expect(prepareKanbanDraft({ kind: 'editLane', laneIdx: 0, draft: 'Current', board }, '## Other')).toEqual({
      stale: true, text: original.replace('Todo', 'Current'),
    });
    expect(prepareKanbanDraft({ kind: 'addCard', laneIdx: 0, draft: 'New', board }, '## Other')).toEqual({
      stale: true, text: original + '- [ ] New\n',
    });
  });

  it('links to the exact extracted sibling even when other folders contain a note with that name', () => {
    const name = 'Q#2 Review (50% complete).md';
    const link = extractCardMeta(extractedNoteLink(name)).links[0]!;
    expect(link.kind).toBe('md');
    expect(resolveLinkTarget('work/tasks.kanban' as WsPath, link.target)).toBe(`work/${name}`);
  });
});
