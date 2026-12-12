import { describe, expect, it } from 'vitest';
import {
  addCard,
  addLane,
  archiveCard,
  archiveLaneCards,
  dueDateStatus,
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
