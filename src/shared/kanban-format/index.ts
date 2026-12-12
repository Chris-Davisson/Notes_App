/**
 * Shared pure parser, serializer, metadata extractor, and immutable operations
 * for Obsidian-compatible Markdown Kanban boards (`.kanban` or `.md` with
 * `kanban-plugin: board` YAML frontmatter).
 *
 * File format (100% compatible with Obsidian's Kanban plugin):
 * - YAML frontmatter with `kanban-plugin: board`
 * - Lanes as `## Lane Title`, optional `**Complete**` marker directly underneath
 * - Cards as `- [ ] Card text` / `- [x] Done card` (multi-line details indented)
 * - Inline Obsidian metadata: `#tags`, `@{YYYY-MM-DD}` due dates, `@@{HH:mm}` times, `[[wikilinks]]`, `[label](target)`
 * - Optional archive section after `***` + `## Archive`
 * - Optional trailing `%% kanban:settings\n```\n{...}\n```\n%%` block
 */

export interface KanbanSettings {
  'kanban-plugin'?: 'board' | 'basic' | 'list' | 'table';
  'lane-width'?: number;
  'show-checkboxes'?: boolean;
  'new-card-insertion-method'?: 'prepend' | 'append';
  [key: string]: unknown;
}

export interface KanbanCard {
  id: string;
  text: string;
  checked: boolean;
}

export interface KanbanLane {
  id: string;
  title: string;
  /** Obsidian `**Complete**` marker: moving a card into this lane automatically checks it off. */
  complete: boolean;
  /** Optional WIP limit (from `Title (N)` suffix or lane header setting). */
  wipLimit?: number;
  cards: KanbanCard[];
}

export interface KanbanBoard {
  frontmatter: string;
  preamble: string;
  lanes: KanbanLane[];
  archive: KanbanCard[];
  settings: KanbanSettings;
  eol: '\n' | '\r\n';
}

export interface KanbanCardLink {
  raw: string;
  label: string;
  target: string;
  kind: 'wiki' | 'md';
}

export interface KanbanCardMeta {
  /** First line with `@{date}` and `@@{time}` tokens kept clean for display or stripped via `cleanTitle`. */
  title: string;
  /** First line with `@{date}`, `@@{time}`, and `#tags` stripped so pills don't duplicate text. */
  cleanTitle: string;
  /** Optional indented continuation lines joined by `\n`. */
  body: string;
  tags: string[];
  dueDate: string | null;
  dueTime: string | null;
  links: KanbanCardLink[];
}

const DEFAULT_FRONTMATTER = '---\n\nkanban-plugin: board\n\n---';

export const EMPTY_KANBAN = `${DEFAULT_FRONTMATTER}

## To Do

- [ ] Add your first task

## In Progress



## Done

**Complete**


%% kanban:settings
\`\`\`
{"kanban-plugin":"board","show-checkboxes":true}
\`\`\`
%%
`;

let nextUid = 1;
const makeId = (prefix: string) => `${prefix}-${nextUid++}`;

/** True when a Markdown file carries Obsidian Kanban YAML frontmatter (`kanban-plugin: ...`). */
export function isObsidianKanbanMarkdown(text: string): boolean {
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const fm = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(clean);
  if (!fm) return false;
  return /^\s*kanban-plugin\s*:\s*\S+/m.test(fm[1] ?? '');
}

const WIP_SUFFIX = /^(.*?)\s+\((\d+)\)\s*$/;

function parseLaneHeading(raw: string): { title: string; wipLimit?: number } {
  const m = WIP_SUFFIX.exec(raw.trim());
  if (m && Number(m[2]) > 0) {
    return { title: m[1]!.trim(), wipLimit: Number(m[2]) };
  }
  return { title: raw.trim() };
}

function formatLaneHeading(lane: KanbanLane): string {
  return lane.wipLimit && lane.wipLimit > 0 ? `${lane.title} (${lane.wipLimit})` : lane.title;
}

const SETTINGS_BLOCK = /\n*%%[ \t]*kanban:settings[ \t]*\n```(?:json)?[ \t]*\n([\s\S]*?)\n```[ \t]*\n%%\s*$/i;

/** Parses Obsidian Kanban Markdown into a structured `KanbanBoard`. */
export function parseKanban(rawText: string): KanbanBoard {
  const eol: '\n' | '\r\n' = rawText.includes('\r\n') ? '\r\n' : '\n';
  let text = (rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText).replace(/\r\n/g, '\n');

  // 1. Extract leading YAML frontmatter if present.
  let frontmatter = '';
  const fmMatch = /^(---[ \t]*\n[\s\S]*?\n---[ \t]*)(?:\n|$)/.exec(text);
  if (fmMatch) {
    frontmatter = fmMatch[1]!;
    text = text.slice(fmMatch[0].length);
  }

  // 2. Extract trailing Obsidian `%% kanban:settings ... %%` JSON block.
  let settings: KanbanSettings = { 'kanban-plugin': 'board', 'show-checkboxes': true };
  const settingsMatch = SETTINGS_BLOCK.exec(text);
  if (settingsMatch) {
    text = text.slice(0, settingsMatch.index);
    try {
      const parsed = JSON.parse(settingsMatch[1]!.trim()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        settings = { ...settings, ...(parsed as KanbanSettings) };
      }
    } catch {
      // Keep default settings if trailing JSON is malformed.
    }
  }

  // 3. Split optional archive section (`***` horizontal rule followed by `## Archive`).
  let mainText = text;
  let archiveText = '';
  const archiveSplit = /\n[ \t]*\*{3,}[ \t]*\n+/.exec(text);
  if (archiveSplit) {
    const after = text.slice(archiveSplit.index + archiveSplit[0].length);
    if (/^##[ \t]+Archive\b/i.test(after.trimStart())) {
      mainText = text.slice(0, archiveSplit.index);
      archiveText = after;
    }
  }

  // 4. Parse lanes & cards from mainText.
  const lines = mainText.split('\n');
  const preambleLines: string[] = [];
  const lanes: KanbanLane[] = [];
  let curLane: KanbanLane | null = null;
  let curCard: KanbanCard | null = null;

  const pushCardLine = (card: KanbanCard, continuation: string) => {
    card.text = `${card.text}\n${continuation}`;
  };

  for (const line of lines) {
    const heading = /^##[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading) {
      curCard = null;
      const { title, wipLimit } = parseLaneHeading(heading[1]!);
      curLane = { id: makeId('lane'), title, complete: false, ...(wipLimit ? { wipLimit } : {}), cards: [] };
      lanes.push(curLane);
      continue;
    }

    if (!curLane) {
      preambleLines.push(line);
      continue;
    }

    if (/^\*\*Complete\*\*[ \t]*$/i.test(line.trim()) && curLane.cards.length === 0) {
      curLane.complete = true;
      continue;
    }

    const task = /^[-*+][ \t]+\[([ xX])\][ \t]*(.*)$/.exec(line);
    if (task) {
      curCard = { id: makeId('card'), checked: task[1]!.toLowerCase() === 'x', text: task[2]! };
      curLane.cards.push(curCard);
      continue;
    }

    // Plain bullet item inside a lane (also accepted as an unchecked card for compatibility with regular `.md` files).
    const bullet = /^[-*+][ \t]+(.*)$/.exec(line);
    if (bullet) {
      curCard = { id: makeId('card'), checked: false, text: bullet[1]! };
      curLane.cards.push(curCard);
      continue;
    }

    // Indented continuation line belonging to the current card.
    if (curCard && /^(?:\t| {2,})\S/.test(line)) {
      pushCardLine(curCard, line.replace(/^(?:\t| {2})/, ''));
      continue;
    }

    if (line.trim() === '') {
      curCard = null;
    }
  }

  // 5. Parse archived cards if present.
  const archive: KanbanCard[] = [];
  if (archiveText) {
    let archCard: KanbanCard | null = null;
    for (const line of archiveText.split('\n')) {
      if (/^##[ \t]+Archive\b/i.test(line)) continue;
      const task = /^[-*+][ \t]+\[([ xX])\][ \t]*(.*)$/.exec(line);
      if (task) {
        archCard = { id: makeId('arch'), checked: task[1]!.toLowerCase() === 'x', text: task[2]! };
        archive.push(archCard);
        continue;
      }
      const bullet = /^[-*+][ \t]+(.*)$/.exec(line);
      if (bullet) {
        archCard = { id: makeId('arch'), checked: true, text: bullet[1]! };
        archive.push(archCard);
        continue;
      }
      if (archCard && /^(?:\t| {2,})\S/.test(line)) {
        pushCardLine(archCard, line.replace(/^(?:\t| {2})/, ''));
      } else if (line.trim() === '') {
        archCard = null;
      }
    }
  }

  const preamble = preambleLines.join('\n').trim();
  return {
    frontmatter: frontmatter || DEFAULT_FRONTMATTER,
    preamble,
    lanes,
    archive,
    settings,
    eol,
  };
}

function serializeCard(card: KanbanCard): string {
  const lines = card.text.split(/\r?\n/);
  const head = `- [${card.checked ? 'x' : ' '}] ${lines[0] ?? ''}`;
  if (lines.length === 1) return head;
  const rest = lines.slice(1).map((l) => `\t${l}`);
  return [head, ...rest].join('\n');
}

/** Serializes a `KanbanBoard` back to clean Obsidian-compatible Markdown. */
export function serializeKanban(board: KanbanBoard): string {
  const parts: string[] = [];
  parts.push(board.frontmatter || DEFAULT_FRONTMATTER);
  if (board.preamble) parts.push(board.preamble);

  for (const lane of board.lanes) {
    const section: string[] = [`## ${formatLaneHeading(lane)}`];
    if (lane.complete) section.push('', '**Complete**');
    else section.push('');
    for (const card of lane.cards) {
      section.push(serializeCard(card));
    }
    if (lane.cards.length === 0) section.push('');
    parts.push(section.join('\n'));
  }

  if (board.archive.length > 0) {
    const archLines = ['***', '', '## Archive', ''];
    for (const card of board.archive) archLines.push(serializeCard(card));
    parts.push(archLines.join('\n'));
  }

  const settingsJson = JSON.stringify(board.settings);
  parts.push(`%% kanban:settings\n\`\`\`\n${settingsJson}\n\`\`\`\n%%`);

  const lf = `${parts.join('\n\n').replace(/\n{4,}/g, '\n\n\n')}\n`;
  return board.eol === '\r\n' ? lf.replace(/\n/g, '\r\n') : lf;
}

/* ============================================================================
 * Card metadata extraction & date helpers
 * ========================================================================== */

const DUE_DATE_RE = /@\{(\d{4}-\d{2}-\d{2})\}/;
const DUE_TIME_RE = /@@\{(\d{1,2}:\d{2}(?:\s*[ap]m)?)\}/i;
const TAG_RE = /(?:^|[\s(])#([A-Za-z][\w/-]*)/g;
const WIKI_LINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
const MD_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

export function extractCardMeta(text: string): KanbanCardMeta {
  const [title = '', ...rest] = text.split(/\r?\n/);
  const body = rest.join('\n');

  const dueDate = DUE_DATE_RE.exec(text)?.[1] ?? null;
  const dueTime = DUE_TIME_RE.exec(text)?.[1] ?? null;

  const tags: string[] = [];
  const seenTags = new Set<string>();
  for (const m of text.matchAll(TAG_RE)) {
    const t = m[1]!;
    const key = t.toLowerCase();
    if (!seenTags.has(key)) {
      seenTags.add(key);
      tags.push(t);
    }
  }

  const links: KanbanCardLink[] = [];
  for (const m of text.matchAll(WIKI_LINK_RE)) {
    const target = m[1]!.trim();
    const label = (m[2] ?? target).trim();
    links.push({ raw: m[0], label, target, kind: 'wiki' });
  }
  for (const m of text.matchAll(MD_LINK_RE)) {
    links.push({ raw: m[0], label: m[1]!, target: m[2]!, kind: 'md' });
  }

  const cleanTitle = title
    .replace(/@\{\d{4}-\d{2}-\d{2}\}/g, '')
    .replace(/@@\{\d{1,2}:\d{2}(?:\s*[ap]m)?\}/gi, '')
    .replace(/(^|\s)#[A-Za-z][\w/-]*/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { title, cleanTitle: cleanTitle || title.trim(), body, tags, dueDate, dueTime, links };
}

/** Adds, updates, or clears `@{YYYY-MM-DD}` on the first line of a card. */
export function setCardDueDate(text: string, date: string | null): string {
  const [first = '', ...rest] = text.split(/\r?\n/);
  let updated: string;
  if (!date) {
    updated = first.replace(/\s*@\{\d{4}-\d{2}-\d{2}\}/g, '').trim();
  } else if (DUE_DATE_RE.test(first)) {
    updated = first.replace(DUE_DATE_RE, `@{${date}}`);
  } else {
    updated = `${first.trimEnd()} @{${date}}`.trim();
  }
  return rest.length > 0 ? [updated, ...rest].join('\n') : updated;
}

export function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function dueDateStatus(date: string, today = todayIsoDate()): 'overdue' | 'today' | 'upcoming' {
  if (date < today) return 'overdue';
  if (date === today) return 'today';
  return 'upcoming';
}

/* ============================================================================
 * Pure immutable board operations
 * ========================================================================== */

export function addLane(board: KanbanBoard, title: string, index?: number): KanbanBoard {
  const lane: KanbanLane = { id: makeId('lane'), title: title.trim() || 'New List', complete: false, cards: [] };
  const lanes = [...board.lanes];
  const at = index === undefined ? lanes.length : Math.max(0, Math.min(index, lanes.length));
  lanes.splice(at, 0, lane);
  return { ...board, lanes };
}

export function renameLane(board: KanbanBoard, laneId: string, title: string): KanbanBoard {
  const trimmed = title.trim();
  if (!trimmed) return board;
  const parsed = parseLaneHeading(trimmed);
  return {
    ...board,
    lanes: board.lanes.map((l) => (l.id === laneId ? { ...l, title: parsed.title, ...(parsed.wipLimit ? { wipLimit: parsed.wipLimit } : {}) } : l)),
  };
}

export function toggleLaneComplete(board: KanbanBoard, laneId: string): KanbanBoard {
  return { ...board, lanes: board.lanes.map((l) => (l.id === laneId ? { ...l, complete: !l.complete } : l)) };
}

export function setLaneWipLimit(board: KanbanBoard, laneId: string, wipLimit?: number): KanbanBoard {
  return {
    ...board,
    lanes: board.lanes.map((l) => {
      if (l.id !== laneId) return l;
      const next = { ...l };
      if (wipLimit && wipLimit > 0) next.wipLimit = Math.round(wipLimit);
      else delete next.wipLimit;
      return next;
    }),
  };
}

export function deleteLane(board: KanbanBoard, laneId: string): KanbanBoard {
  return { ...board, lanes: board.lanes.filter((l) => l.id !== laneId) };
}

export function moveLane(board: KanbanBoard, fromIndex: number, toIndex: number): KanbanBoard {
  if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= board.lanes.length) return board;
  const lanes = [...board.lanes];
  const [moved] = lanes.splice(fromIndex, 1);
  if (!moved) return board;
  const clamped = Math.max(0, Math.min(toIndex, lanes.length));
  lanes.splice(clamped, 0, moved);
  return { ...board, lanes };
}

export function addCard(board: KanbanBoard, laneId: string, text: string, position?: 'top' | 'bottom'): KanbanBoard {
  const trimmed = text.trim();
  if (!trimmed) return board;
  const pos = position ?? (board.settings['new-card-insertion-method'] === 'prepend' ? 'top' : 'bottom');
  return {
    ...board,
    lanes: board.lanes.map((l) => {
      if (l.id !== laneId) return l;
      const card: KanbanCard = { id: makeId('card'), text: trimmed, checked: l.complete };
      return { ...l, cards: pos === 'top' ? [card, ...l.cards] : [...l.cards, card] };
    }),
  };
}

export function updateCard(board: KanbanBoard, laneId: string, cardId: string, patch: Partial<Pick<KanbanCard, 'text' | 'checked'>>): KanbanBoard {
  return {
    ...board,
    lanes: board.lanes.map((l) =>
      l.id !== laneId ? l : { ...l, cards: l.cards.map((c) => (c.id === cardId ? { ...c, ...patch } : c)) },
    ),
  };
}

export function deleteCard(board: KanbanBoard, laneId: string, cardId: string): KanbanBoard {
  return {
    ...board,
    lanes: board.lanes.map((l) => (l.id !== laneId ? l : { ...l, cards: l.cards.filter((c) => c.id !== cardId) })),
  };
}

export function duplicateCard(board: KanbanBoard, laneId: string, cardId: string): KanbanBoard {
  return {
    ...board,
    lanes: board.lanes.map((l) => {
      if (l.id !== laneId) return l;
      const idx = l.cards.findIndex((c) => c.id === cardId);
      if (idx < 0) return l;
      const orig = l.cards[idx]!;
      const copy: KanbanCard = { id: makeId('card'), text: orig.text, checked: orig.checked };
      const cards = [...l.cards];
      cards.splice(idx + 1, 0, copy);
      return { ...l, cards };
    }),
  };
}

export function moveCard(board: KanbanBoard, fromLaneId: string, cardId: string, toLaneId: string, toIndex: number): KanbanBoard {
  const fromLane = board.lanes.find((l) => l.id === fromLaneId);
  const toLane = board.lanes.find((l) => l.id === toLaneId);
  if (!fromLane || !toLane) return board;
  const srcIndex = fromLane.cards.findIndex((c) => c.id === cardId);
  if (srcIndex < 0) return board;
  const orig = fromLane.cards[srcIndex]!;
  // Auto-check when dropped into a `**Complete**` lane (Obsidian Kanban behavior).
  const moved: KanbanCard = toLane.complete && fromLaneId !== toLaneId ? { ...orig, checked: true } : orig;

  return {
    ...board,
    lanes: board.lanes.map((l) => {
      if (fromLaneId === toLaneId && l.id === fromLaneId) {
        const cards = [...l.cards];
        cards.splice(srcIndex, 1);
        const adjusted = toIndex > srcIndex ? toIndex - 1 : toIndex;
        const clamped = Math.max(0, Math.min(adjusted, cards.length));
        cards.splice(clamped, 0, moved);
        return { ...l, cards };
      }
      if (l.id === fromLaneId) {
        return { ...l, cards: l.cards.filter((c) => c.id !== cardId) };
      }
      if (l.id === toLaneId) {
        const cards = [...l.cards];
        const clamped = Math.max(0, Math.min(toIndex, cards.length));
        cards.splice(clamped, 0, moved);
        return { ...l, cards };
      }
      return l;
    }),
  };
}

export function archiveCard(board: KanbanBoard, laneId: string, cardId: string): KanbanBoard {
  const lane = board.lanes.find((l) => l.id === laneId);
  const card = lane?.cards.find((c) => c.id === cardId);
  if (!card) return board;
  return {
    ...board,
    lanes: board.lanes.map((l) => (l.id !== laneId ? l : { ...l, cards: l.cards.filter((c) => c.id !== cardId) })),
    archive: [{ ...card, checked: true }, ...board.archive],
  };
}

export function archiveLaneCards(board: KanbanBoard, laneId: string, completedOnly: boolean): KanbanBoard {
  const lane = board.lanes.find((l) => l.id === laneId);
  if (!lane) return board;
  const toArchive = lane.cards.filter((c) => !completedOnly || c.checked);
  if (toArchive.length === 0) return board;
  const keep = lane.cards.filter((c) => completedOnly && !c.checked);
  return {
    ...board,
    lanes: board.lanes.map((l) => (l.id !== laneId ? l : { ...l, cards: keep })),
    archive: [...toArchive.map((c) => ({ ...c, checked: true })), ...board.archive],
  };
}

export function restoreArchivedCard(board: KanbanBoard, cardId: string, toLaneId?: string): KanbanBoard {
  const card = board.archive.find((c) => c.id === cardId);
  const target = (toLaneId ? board.lanes.find((l) => l.id === toLaneId) : board.lanes[0]) ?? null;
  if (!card || !target) return board;
  return {
    ...board,
    archive: board.archive.filter((c) => c.id !== cardId),
    lanes: board.lanes.map((l) => (l.id !== target.id ? l : { ...l, cards: [...l.cards, { ...card, checked: l.complete }] })),
  };
}

export function clearArchive(board: KanbanBoard): KanbanBoard {
  return board.archive.length === 0 ? board : { ...board, archive: [] };
}

export function sortLaneCards(board: KanbanBoard, laneId: string, by: 'dueDate' | 'alpha' | 'completedLast'): KanbanBoard {
  return {
    ...board,
    lanes: board.lanes.map((l) => {
      if (l.id !== laneId) return l;
      const cards = [...l.cards];
      if (by === 'dueDate') {
        cards.sort((a, b) => {
          const da = extractCardMeta(a.text).dueDate ?? '9999-99-99';
          const db = extractCardMeta(b.text).dueDate ?? '9999-99-99';
          return da.localeCompare(db) || a.text.localeCompare(b.text);
        });
      } else if (by === 'alpha') {
        cards.sort((a, b) => extractCardMeta(a.text).cleanTitle.localeCompare(extractCardMeta(b.text).cleanTitle, undefined, { sensitivity: 'base' }));
      } else {
        cards.sort((a, b) => Number(a.checked) - Number(b.checked));
      }
      return { ...l, cards };
    }),
  };
}
