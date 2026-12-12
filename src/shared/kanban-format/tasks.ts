import type { AddTaskRequest, LinkedTask, TaskAnchor } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';
import { linkText, targetSuffix } from '../references/resolve';
import { scanMarkdown } from '../references/scan';
import { addCard, extractCardMeta, isObsidianKanbanMarkdown, parseKanban, serializeKanban, type KanbanBoard } from '.';

/** A new board has no sample task to clean up. Existing boards keep their own layout. */
export const TASK_BOARD = '---\nkanban-plugin: board\n---\n\n## To Do\n\n## In Progress\n\n## Done\n\n**Complete**\n';

export function isTaskBoard(path: WsPath, text: string) {
  return /\.kanban$/i.test(path) || (/\.md$/i.test(path) && isObsidianKanbanMarkdown(text));
}

export function sourceAnchor(raw: string): TaskAnchor | null {
  const suffix = targetSuffix(raw);
  if (suffix === '#page') return { kind: 'page' };
  const line = /^#L([1-9]\d*)$/.exec(suffix);
  if (line && Number.isSafeInteger(Number(line[1]))) return { kind: 'line', line: Number(line[1]) };
  if (suffix.startsWith('#node=') && suffix.length > 6) {
    try { return { kind: 'node', id: decodeURIComponent(suffix.slice(6)) }; } catch { return null; }
  }
  return null;
}

export function taskDestination(board: WsPath, source: WsPath, anchor: TaskAnchor): string {
  const suffix = anchor.kind === 'node' ? '#node=' + encodeURIComponent(anchor.id).replace(/\(/g, '%28').replace(/\)/g, '%29')
    : anchor.kind === 'line' ? '#L' + anchor.line : '#page';
  if (!sourceAnchor(suffix)) throw new Error('Select a source line or Page column.');
  return linkText(board, source, './source' + suffix, false);
}

/** The card's source is its last live Markdown link (not in code, not an image) with a task anchor. */
function sourceLink(text: string, accept: (raw: string) => boolean): string | undefined {
  return scanMarkdown(text).filter((r) => r.kind === 'mdLink' && accept(r.raw) && sourceAnchor(r.raw)).at(-1)?.raw;
}

/** Read actual cards rather than caching a second copy of their completion state. */
export function linkedTasks(board: WsPath, model: KanbanBoard, destinations: ReadonlySet<string>): LinkedTask[] {
  const found: LinkedTask[] = [];
  for (const lane of [...model.lanes, { title: 'Archive', cards: model.archive }]) {
    for (const card of lane.cards) {
      const range = model.source?.cards.get(card.id);
      if (!range) continue;
      const raw = sourceLink(card.text, (r) => destinations.has(r));
      if (raw) found.push({ board, lane: lane.title, title: extractCardMeta(card.text).title, checked: card.checked, line: range.firstLine, raw });
    }
  }
  return found;
}

export function insertLinkedTask(request: AddTaskRequest, current: string | null) {
  const { source, board, anchor, lane, title } = request;
  if (current === null && !/\.kanban$/i.test(board)) throw new Error('New task boards use the .kanban extension.');
  if (!isTaskBoard(board, current ?? '')) throw new Error('Choose a Kanban board.');
  if (!title.trim() || /[\r\n\0]/.test(title)) throw new Error('Enter a single-line task title.');
  const page = /\.(page|canvas)$/i.test(source);
  if (board === source || (page ? anchor.kind === 'line' : anchor.kind !== 'line' || !/\.(md|mdx|markdown)$/i.test(source))) {
    throw new Error('Select a different note or Page as the source.');
  }
  const model = parseKanban(current ?? TASK_BOARD);
  const target = model.lanes[lane];
  if (!target || target.complete) throw new Error('Choose an open list on this board.');
  const raw = taskDestination(board, source, anchor);
  const text = title.trim() + '\n[Source](' + raw + ')';
  const all = [...model.lanes.flatMap((l) => l.cards), ...model.archive];
  if (all.some((c) => sourceLink(c.text, (r) => r === raw))) throw new Error('This task is already linked to the same source. Open it from Linked tasks.');
  const updated = serializeKanban(addCard(model, target.id, text));
  // Unfinished fences or other malformed Markdown could absorb a new card.
  // Refuse to write unless it round-trips to precisely one card in the requested list.
  const next = parseKanban(updated);
  const added = next.lanes[lane]?.cards.find((c) => c.text === text && !c.checked);
  const line = added && next.source?.cards.get(added.id)?.firstLine;
  if (!line || next.lanes.reduce((n, l) => n + l.cards.length, next.archive.length) !== all.length + 1) {
    throw new Error('The board could not preserve this task. Check the list in Markdown view.');
  }
  const task: LinkedTask = { board, title: title.trim(), lane: target.title, checked: false, line, raw };
  return { text: updated, task };
}
