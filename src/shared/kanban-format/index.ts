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
  /** Original markup retained by immutable operations and omitted for newly built boards. */
  source?: KanbanSource;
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

/** Keep layout separate from the editable model. Unknown Markdown stays in its
 * original slot, and a moved card carries its own spelling and indentation. */
interface SourceSection {
  heading: string;
  title: string;
  complete: boolean;
  parts: (string | { card: true } | { marker: string })[];
}

interface KanbanSource {
  text: string;
  header: string;
  lanes: Map<string, SourceSection>;
  archive?: SourceSection;
  cards: Map<string, { original: KanbanCard; raw: string; firstLine: number; lastLine: number }>;
  settingsBlock: string;
  settings: KanbanSettings;
  invalidSettings: boolean;
}

const SETTINGS_BLOCK = /^%%[ \t]*kanban:settings[ \t]*\r?\n```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*\r?\n%%\s*$(?![\s\S])/im;
const TASK = /^([-*+][ \t]+)\[([ xX])\]([ \t]*)(.*)$/;
const BULLET = /^([-*+][ \t]+)(.*)$/;
const INDENT = /^(?:\t| {2})/;

/** Parse the model and retain raw lines, including mixed endings and final whitespace. */
export function parseKanban(rawText: string): KanbanBoard {
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const bom = rawText.startsWith('\uFEFF') ? '\uFEFF' : '';
  let text = rawText.slice(bom.length);
  const fm = /^(---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*)(?:\r?\n|$)/.exec(text);
  if (fm) text = text.slice(fm[0].length);

  let settings: KanbanSettings = { 'kanban-plugin': 'board', 'show-checkboxes': true };
  const block = SETTINGS_BLOCK.exec(text);
  let invalidSettings = false;
  if (block) {
    text = text.slice(0, block.index);
    try {
      const parsed: unknown = JSON.parse(block[1]!);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) invalidSettings = true;
      else settings = { ...settings, ...parsed };
    } catch {
      invalidSettings = true;
    }
  }

  const source: KanbanSource = {
    text: rawText, header: bom + (fm?.[0] ?? ''), lanes: new Map(), cards: new Map(),
    settingsBlock: block?.[0] ?? '', settings: { ...settings }, invalidSettings,
  };
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const firstLine = 1 + (source.header.match(/\n/g)?.length ?? 0);
  const content = (i: number) => (lines[i] ?? '').replace(/\r?\n$/, '');
  const lanes: KanbanLane[] = [];
  const archive: KanbanCard[] = [];
  let section: SourceSection | undefined;
  let cards: KanbanCard[] = [];
  let fence: string | null = null;
  let preamble = '';

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const line = content(i);
    // Never interpret example Markdown in a fenced block as live cards or lanes.
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence || delimiter) {
      if (!fence) fence = delimiter![1]!;
      else if (delimiter?.[1]?.startsWith(fence) && !delimiter[2]?.trim()) fence = null;
      if (section) section.parts.push(raw);
      else preamble += raw;
      continue;
    }

    if (!source.archive && /^\*{3,}[ \t]*$/.test(line)) {
      let j = i + 1;
      while (j < lines.length && !content(j).trim()) j++;
      if (/^##[ \t]+Archive[ \t]*$/i.test(content(j))) {
        section = { heading: lines.slice(i, j + 1).join(''), title: '', complete: false, parts: [] };
        source.archive = section;
        cards = archive;
        i = j;
        continue;
      }
    }
    const heading = /^##[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading && !source.archive) {
      const lane: KanbanLane = { id: makeId('lane'), ...parseLaneHeading(heading[1]!), complete: false, cards: [] };
      lanes.push(lane);
      cards = lane.cards;
      section = { heading: raw, title: formatLaneHeading(lane), complete: false, parts: [] };
      source.lanes.set(lane.id, section);
      continue;
    }
    if (!section) {
      preamble += raw;
      continue;
    }
    if (!source.archive && !section.complete && cards.length === 0 && /^\*\*Complete\*\*$/i.test(line.trim())) {
      lanes[lanes.length - 1]!.complete = section.complete = true;
      section.parts.push({ marker: raw });
      continue;
    }

    const task = TASK.exec(line);
    const bullet = task ?? BULLET.exec(line);
    if (!bullet) {
      section.parts.push(raw);
      continue;
    }
    const start = i;
    const body = [task ? task[4]! : bullet[2]!];
    // Blank lines belong to the card only when followed by more indented detail.
    // The writer uses a single tab even on an empty paragraph.
    let j = i + 1;
    while (j < lines.length) {
      const next = content(j);
      if (INDENT.test(next)) {
        while (i + 1 < j) {
          body.push('');
          i++;
        }
        body.push(next.replace(INDENT, ''));
        i = j;
      } else if (next.trim()) break;
      j++;
    }
    const card = { id: makeId('card'), text: body.join('\n'), checked: task ? task[2] !== ' ' : !!source.archive };
    cards.push(card);
    source.cards.set(card.id, { original: { ...card }, raw: lines.slice(start, i + 1).join(''), firstLine: firstLine + start, lastLine: firstLine + i });
    section.parts.push({ card: true });
  }
  source.header += preamble;
  if (/^%%[ \t]*kanban:settings\b/im.test(text)) source.invalidSettings = true;
  return {
    frontmatter: fm?.[1]?.replace(/\r\n/g, '\n') || DEFAULT_FRONTMATTER,
    preamble: preamble.trim().replace(/\r\n/g, '\n'), lanes, archive, settings, eol, source,
  };
}

/** A checkbox edit replaces just its marker. Only a changed card body is reindented. */
function serializeCard(board: KanbanBoard, card: KanbanCard): string {
  const saved = board.source?.cards.get(card.id);
  const mark = card.checked ? 'x' : ' ';
  if (saved && saved.original.text === card.text) {
    if (saved.original.checked === card.checked) return saved.raw;
    return saved.raw.replace(/^([-*+][ \t]+)(?:\[[ xX]\])?/, (prefix, bullet: string) =>
      prefix === bullet ? `${bullet}[${mark}] ` : `${bullet}[${mark}]`);
  }
  const first = saved?.raw.split('\n', 1)[0]?.replace(/\r$/, '') ?? '';
  const task = TASK.exec(first);
  const bullet = task?.[1] ?? BULLET.exec(first)?.[1] ?? '- ';
  const check = task && saved?.original.checked === card.checked ? task[2] : mark;
  const end = saved ? (/\r?\n$/.exec(saved.raw)?.[0] ?? '') : board.eol;
  return `${bullet}[${check}]${task?.[3] ?? ' '}${card.text.replace(/\r?\n/g, board.eol + '\t')}${end}`;
}

/** Serialize edits without normalizing surrounding prose, code, YAML or settings. */
export function serializeKanban(board: KanbanBoard): string {
  const { source, eol } = board;
  let out = source?.header ?? [board.frontmatter || DEFAULT_FRONTMATTER, board.preamble].filter(Boolean).join('\n\n').replace(/\r?\n/g, eol) + eol + eol;
  const append = (raw: string) => {
    if (!raw) return;
    if (out && out !== '\uFEFF' && !out.endsWith('\n')) out += eol;
    out += raw;
  };
  const writeSection = (lane: KanbanLane | null, original?: SourceSection) => {
    const cards = lane?.cards ?? board.archive;
    const title = lane ? formatLaneHeading(lane) : '';
    if (!original) append(lane ? `## ${title}${eol}${eol}` : ['***', '', '## Archive', '', ''].join(eol));
    else if (!lane || original.title === title) append(original.heading);
    else append(original.heading.replace(/^(##[ \t]+).*?(?=[ \t]*(?:\r?\n)?$)/, (_, prefix: string) => prefix + title));
    if (lane?.complete && !original?.complete) append(`**Complete**${eol}`);
    let index = 0;
    // Existing cards fill the original card slots in order. A new card is written
    // just before the card that follows it, so prepending keeps the lane's spacing.
    const isNew = (card: KanbanCard) => !source?.cards.has(card.id);
    for (const part of original?.parts ?? []) {
      if (typeof part === 'string') append(part);
      else if ('marker' in part) {
        if (lane?.complete) append(part.marker);
      } else {
        while (index < cards.length && isNew(cards[index]!)) append(serializeCard(board, cards[index++]!));
        if (index < cards.length) append(serializeCard(board, cards[index++]!));
      }
    }
    while (index < cards.length) append(serializeCard(board, cards[index++]!));
  };

  // Never let deleting a list also delete prose or fenced examples the board didn't display.
  const kept = new Set(board.lanes.map((lane) => lane.id));
  for (const [id, section] of source?.lanes ?? []) {
    if (!kept.has(id) && section.parts.some((p) => typeof p === 'string' && p.trim())) {
      throw new Error('This list also contains other text. Use Markdown view to review it before deleting the list.');
    }
  }
  for (const lane of board.lanes) writeSection(lane, source?.lanes.get(lane.id));
  if (board.archive.length || source?.archive) writeSection(null, source?.archive);

  const settingsJson = JSON.stringify(board.settings);
  if (source && JSON.stringify(source.settings) === settingsJson) append(source.settingsBlock);
  else {
    if (source?.invalidSettings) throw new Error('Fix the Kanban settings in Markdown view before changing them here.');
    append(['%% kanban:settings', '```', settingsJson, '```', '%%', ''].join(eol));
  }
  return out;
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

/** The indices are meaningful only on the parsed snapshot where editing started. */
export type KanbanDraft = { board: KanbanBoard; draft: string } & (
  | { kind: 'editCard'; laneIdx: number; cardIdx: number }
  | { kind: 'addCard' | 'editLane'; laneIdx: number }
  | { kind: 'addLane' }
);

export function hasDraftChanges(edit: KanbanDraft): boolean {
  if (!edit.draft.trim()) return false;
  switch (edit.kind) {
    case 'editCard': return edit.draft !== edit.board.lanes[edit.laneIdx]?.cards[edit.cardIdx]?.text;
    case 'editLane': return edit.draft.trim() !== edit.board.lanes[edit.laneIdx]?.title;
    default: return true;
  }
}

/** A stale draft is a recovery snapshot only. Never replay its indices on a newer board. */
export function prepareKanbanDraft(edit: KanbanDraft, currentText: string | undefined): { stale: boolean; text: string } | null {
  if (!hasDraftChanges(edit)) return null;
  const { board, draft } = edit;
  let next: KanbanBoard;
  if (edit.kind === 'addLane') next = addLane(board, draft);
  else {
    const lane = board.lanes[edit.laneIdx]!;
    if (edit.kind === 'editCard') next = updateCard(board, lane.id, lane.cards[edit.cardIdx]!.id, { text: draft });
    else if (edit.kind === 'addCard') next = addCard(board, lane.id, draft);
    else next = renameLane(board, lane.id, draft);
  }
  return { stale: currentText === undefined || currentText !== board.source?.text, text: serializeKanban(next) };
}

/** New notes are created beside the board. A relative link is unique, even if
 * the same note name exists elsewhere, and keeps the target after a move. */
export function extractedNoteLink(fileName: string): string {
  const label = fileName.replace(/\.md$/i, '').replace(/[[\]]/g, '');
  const url = encodeURIComponent(fileName).replace(/\(/g, '%28').replace(/\)/g, '%29');
  return `[${label}](./${url})`;
}
