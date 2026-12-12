import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ViewServices } from '../../contracts/view-renderers';
import {
  addLane,
  archiveCard,
  archiveLaneCards,
  clearArchive,
  deleteCard,
  deleteLane,
  dueDateStatus,
  duplicateCard,
  extractCardMeta,
  extractedNoteLink,
  moveCard,
  moveLane,
  parseKanban,
  prepareKanbanDraft,
  hasDraftChanges,
  type KanbanDraft,
  restoreArchivedCard,
  serializeKanban,
  setCardDueDate,
  setLaneWipLimit,
  sortLaneCards,
  toggleLaneComplete,
  updateCard,
  type KanbanBoard,
  type KanbanCard,
  type KanbanLane,
} from '../../shared/kanban-format';
import { resolveLinkTarget, wikiKeys, wikiLookupKey } from '../../shared/references/resolve';
import { wsBasename, wsDirname, wsDuplicateName, wsJoin } from '../../shared/workspace-path';
import { onReveal, takeTitleFocus } from './reveal';
import { revealTaskSource } from './task-source';
import { useBufferUndoRedo } from './undo-redo';
import './kanban-view.css';

export interface KanbanViewProps {
  path: WsPath;
  services: ViewServices;
  viewKey: string;
  autoFocus: boolean;
  onReady(): void;
}

type DragPayload = { kind: 'card'; laneIdx: number; cardIdx: number } | { kind: 'lane'; laneIdx: number };

interface MenuEntry {
  label: string;
  checked?: boolean;
  danger?: boolean;
  sep?: boolean;
  run?(): void;
}

interface FloatingMenu {
  x: number;
  y: number;
  items: MenuEntry[];
}

const CARD_DRAG_MIME = 'application/x-notes-kanban-card';
const LANE_DRAG_MIME = 'application/x-notes-kanban-lane';
const EXTERNAL_URL = /^(?:https?:|mailto:)/i;
const DEFAULT_LANE_WIDTH = 272;
const MIN_LANE_WIDTH = 220;
const MAX_LANE_WIDTH = 440;

function stripBoardExt(name: string): string {
  return name.replace(/\.(?:kanban|md|markdown)$/i, '') || name;
}

function boardExtOf(name: string): string {
  const m = /(\.(?:kanban|md|markdown))$/i.exec(name);
  return m ? m[1]! : '.kanban';
}

function sanitizeNoteStem(raw: string): string {
  const clean = raw
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => alias ?? target)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[\\/:*?"<>|[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  return clean || 'Card Note';
}

function clampMenu(clientX: number, clientY: number, count: number): { x: number; y: number } {
  const x = Math.min(clientX, Math.max(8, window.innerWidth - 220));
  const y = Math.min(clientY, Math.max(8, window.innerHeight - count * 30 - 24));
  return { x, y };
}

/**
 * Block: view-renderers (renderer). Obsidian-compatible plain-Markdown Kanban
 * board (`.kanban` or `.md` with `kanban-plugin: board`).
 */
export function KanbanView({ path, services, viewKey, autoFocus, onReady }: KanbanViewProps) {
  const { buffers } = services;
  const [text, setText] = useState(() => buffers.get(path)?.text ?? '');
  const [readOnly, setReadOnly] = useState(() => buffers.get(path)?.state === 'readOnly');
  const { commitEdit, onKeyDown } = useBufferUndoRedo(path, buffers, viewKey);

  const rootRef = useRef<HTMLDivElement>(null);
  const readyRef = useRef(false);

  useEffect(() => {
    const sync = () => {
      const b = buffers.get(path);
      setText(b?.text ?? '');
      setReadOnly(b?.state === 'readOnly');
    };
    sync();
    return buffers.subscribe(path, (e) => {
      if (e.type === 'changed' || e.type === 'reloaded') sync();
    });
  }, [buffers, path]);

  useEffect(() => {
    if (!readyRef.current) {
      readyRef.current = true;
      onReady();
    }
  }, [onReady]);

  useEffect(() => {
    if (autoFocus) rootRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const board = useMemo(() => parseKanban(text), [text]);

  // The draft owns its original board. An outside edit must never redirect an
  // edit, drag, date change or asynchronous extraction to a different card.
  const [draft, setDraftState] = useState<KanbanDraft | null>(null);
  const draftRef = useRef<KanbanDraft | null>(null);
  const setDraft = useCallback((next: KanbanDraft | null) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);
  const [notice, setNotice] = useState<string | null>(null);
  const startDraft = useCallback((next: KanbanDraft) => {
    if (draftRef.current && hasDraftChanges(draftRef.current)) {
      setNotice('Save or cancel the current edit first.');
      return;
    }
    if (buffers.get(path)?.text !== next.board.source?.text) {
      setNotice('The board changed. Select the card or list again.');
      return;
    }
    setNotice(null);
    setDraft(next);
  }, [buffers, path, setDraft]);

  const commitBoard = useCallback(
    (next: KanbanBoard): boolean => {
      const buffer = buffers.get(path);
      if (readOnly || !buffer || buffer.state === 'readOnly') return false;
      if (next.source?.text !== buffer.text) {
        setNotice('The board changed. Select the card or list again.');
        return false;
      }
      if (draftRef.current && hasDraftChanges(draftRef.current)) {
        setNotice('Save or cancel the current edit first.');
        return false;
      }
      try {
        const updated = serializeKanban(next);
        setNotice(null);
        setDraft(null);
        commitEdit(updated);
        return true;
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Use Markdown view to edit this board safely.');
        return false;
      }
    },
    [buffers, path, commitEdit, readOnly, setDraft],
  );

  // Manual Save, tab switches, close and an external write all pass through
  // this same synchronous snapshot comparison before any buffer mutation.
  const saveDraft = useCallback((keepOpen = false) => {
    const edit = draftRef.current;
    if (!edit) return;
    const buffer = buffers.get(path);
    const result = prepareKanbanDraft(edit, buffer?.text);
    if (result && (result.stale || buffer?.state === 'readOnly')) return result.text;
    setDraft(null);
    setNotice(null);
    if (result) commitEdit(result.text);
    if (keepOpen && edit.kind === 'addCard') {
      setDraft({ ...edit, board: result ? parseKanban(result.text) : edit.board, draft: '' });
      requestAnimationFrame(() => newCardInputRef.current?.focus());
    }
  }, [buffers, path, commitEdit, setDraft]);

  const recordUnsaved = services.recordUnsaved;
  useEffect(() => {
    const flush = async () => {
      const stale = saveDraft();
      if (stale !== undefined) await recordUnsaved(path, stale);
    };
    const remove = buffers.addFlusher(path, {
      pending: () => !!draftRef.current && hasDraftChanges(draftRef.current),
      hasUnstoredEdits: () => !!draftRef.current && hasDraftChanges(draftRef.current) && draftRef.current.board.source?.text === buffers.get(path)?.text,
      flush,
    });
    return () => {
      remove();
      if (draftRef.current) void flush().catch((error: unknown) => console.error('Cannot preserve Kanban draft', error));
    };
  }, [buffers, path, recordUnsaved, saveDraft]);

  // ---- Inline board title rename (+ auto-focus on New Kanban Board) --------
  const baseName = wsBasename(path);
  const displayTitle = stripBoardExt(baseName);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(displayTitle);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTitleDraft(displayTitle);
    if (takeTitleFocus(path) && services.renameFile) {
      setEditingTitle(true);
    } else {
      setEditingTitle(false);
    }
  }, [path, displayTitle, services.renameFile]);

  useEffect(() => {
    if (editingTitle) {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [editingTitle]);

  const commitTitle = useCallback(async () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim().replace(/\.+$/, '');
    if (!trimmed || !services.renameFile) {
      setTitleDraft(displayTitle);
      return;
    }
    const ext = boardExtOf(baseName);
    const nextFileName = trimmed.toLowerCase().endsWith(ext.toLowerCase()) ? trimmed : `${trimmed}${ext}`;
    if (nextFileName === baseName) return;
    const ok = await services.renameFile(path, nextFileName);
    if (!ok) setTitleDraft(displayTitle);
  }, [baseName, displayTitle, path, services, titleDraft]);

  // ---- Filtering, Layout, Archive & Settings state -------------------------
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  useEffect(() => onReveal(path, (line, snippet) => {
    const candidates = [...(board.source?.cards ?? [])].filter(([, source]) => source.raw.includes(snippet.text));
    const match = candidates.find(([, source]) => line >= source.firstLine && line <= source.lastLine)
      ?? (candidates.length === 1 ? candidates[0] : undefined);
    if (!match) {
      setNotice('No matching card here. Open Markdown view to check the source.');
      return;
    }
    setSearch('');
    setActiveTag(null);
    setShowArchive(board.archive.some((card) => card.id === match[0]));
    setHighlight(match[0]);
  }), [path, board]);

  useEffect(() => {
    if (highlight) rootRef.current?.querySelector('.is-search-match')?.scrollIntoView({ block: 'center', inline: 'center' });
  }, [highlight]);

  const layoutMode: 'board' | 'list' = board.settings['kanban-plugin'] === 'list' ? 'list' : 'board';
  const showCheckboxes = board.settings['show-checkboxes'] !== false;
  const insertionMethod: 'append' | 'prepend' = board.settings['new-card-insertion-method'] === 'prepend' ? 'prepend' : 'append';
  const rawLaneWidth = typeof board.settings['lane-width'] === 'number' ? board.settings['lane-width'] : DEFAULT_LANE_WIDTH;
  const laneWidth = Math.max(MIN_LANE_WIDTH, Math.min(MAX_LANE_WIDTH, rawLaneWidth));

  const updateSettings = useCallback(
    (patch: Partial<KanbanBoard['settings']>) => {
      commitBoard({ ...board, settings: { ...board.settings, ...patch } });
    },
    [board, commitBoard],
  );

  // Collect all unique tags across the board for the filter strip.
  const allTags = useMemo(() => {
    const map = new Map<string, string>();
    for (const lane of board.lanes) {
      for (const card of lane.cards) {
        for (const tag of extractCardMeta(card.text).tags) {
          const k = tag.toLowerCase();
          if (!map.has(k)) map.set(k, tag);
        }
      }
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }, [board.lanes]);

  const stats = useMemo(() => {
    let total = 0;
    let done = 0;
    for (const lane of board.lanes) {
      total += lane.cards.length;
      for (const card of lane.cards) if (card.checked) done++;
    }
    return { total, done };
  }, [board.lanes]);

  const query = search.trim().toLowerCase();
  const cardMatches = useCallback(
    (card: KanbanCard) => {
      if (activeTag) {
        const tags = extractCardMeta(card.text).tags;
        if (!tags.some((t) => t.toLowerCase() === activeTag.toLowerCase())) return false;
      }
      if (query && !card.text.toLowerCase().includes(query)) return false;
      return true;
    },
    [activeTag, query],
  );

  const staleDraft = draft && draft.board.source?.text !== text ? draft : null;
  const activeDraft = staleDraft ? null : draft;
  const editingCard = activeDraft?.kind === 'editCard' ? activeDraft : null;
  const editingLane = activeDraft?.kind === 'editLane' ? activeDraft : null;
  const addingCard = activeDraft?.kind === 'addCard' ? activeDraft : null;
  const addingCardLaneIdx = addingCard?.laneIdx ?? null;
  const addingLane = activeDraft?.kind === 'addLane';
  const newCardInputRef = useRef<HTMLTextAreaElement>(null);
  const editCardInputRef = useRef<HTMLTextAreaElement>(null);
  const editLaneInputRef = useRef<HTMLInputElement>(null);
  const newLaneInputRef = useRef<HTMLInputElement>(null);

  const [wipLane, setWipLane] = useState<{ laneIdx: number; draft: string } | null>(null);
  const [datePicker, setDatePicker] = useState<{ laneIdx: number; cardIdx: number } | null>(null);
  const [menu, setMenu] = useState<FloatingMenu | null>(null);

  useEffect(() => {
    if (addingCardLaneIdx !== null) newCardInputRef.current?.focus();
  }, [addingCardLaneIdx]);

  const editingCardKey = editingCard ? `${editingCard.laneIdx}:${editingCard.cardIdx}` : null;
  const editingLaneKey = editingLane ? editingLane.laneIdx : null;

  useEffect(() => {
    if (editingCardKey !== null) {
      const el = editCardInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  }, [editingCardKey]);

  useEffect(() => {
    if (editingLaneKey !== null) {
      editLaneInputRef.current?.focus();
      editLaneInputRef.current?.select();
    }
  }, [editingLaneKey]);

  useEffect(() => {
    if (addingLane) newLaneInputRef.current?.focus();
  }, [addingLane]);

  // Close floating menus / settings popover on outside click or Escape.
  useEffect(() => {
    if (!menu && !showSettings) return;
    const onDown = () => {
      setMenu(null);
      setShowSettings(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(null);
        setShowSettings(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, showSettings]);

  // ---- Workspace link resolution -------------------------------------------
  const openCardLink = useCallback(
    (kind: 'wiki' | 'md', target: string) => {
      if (EXTERNAL_URL.test(target)) {
        window.open(target, '_blank', 'noopener,noreferrer');
        return;
      }
      if (kind === 'md') {
        const resolved = resolveLinkTarget(path, target);
        if (resolved) {
          revealTaskSource(resolved, target);
          services.open(resolved);
        }
        return;
      }
      const raw = target.split('#', 1)[0]!.trim().replace(/^\/+/, '');
      if (!raw) return;
      const key = wikiLookupKey(raw);
      const tail = raw.toLowerCase();
      const matches = services.files.files().filter((file) => {
        if (!wikiKeys(file).includes(key)) return false;
        if (!tail.includes('/')) return true;
        const candidate = `/${file.toLowerCase()}`;
        return candidate.endsWith(`/${tail}`) || candidate.endsWith(`/${tail}.md`);
      });
      if (matches.length === 1) {
        services.open(matches[0]!);
        return;
      }
      if (matches.length > 1 || raw.includes('/')) {
        setNotice(matches.length ? 'Several notes match. Include the folder in the link.' : 'The linked note could not be found.');
        return;
      }
      // If target doesn't exist yet, create it beside the board (Obsidian style).
      if (!readOnly) {
        const stem = sanitizeNoteStem(raw);
        const targetPath = wsJoin(wsDirname(path), stem.toLowerCase().endsWith('.md') ? stem : `${stem}.md`);
        void services.createNote(targetPath, `# ${stripBoardExt(stem)}\n`).then((ok) => {
          if (ok) services.open(targetPath);
        });
      }
    },
    [path, readOnly, services],
  );

  // ---- Card & Lane actions -------------------------------------------------
  const createNoteFromCard = useCallback(
    async (laneIdx: number, cardIdx: number) => {
      const lane = board.lanes[laneIdx];
      const card = lane?.cards[cardIdx];
      if (!lane || !card || readOnly) return;
      if (board.source?.text !== buffers.get(path)?.text || (draftRef.current && hasDraftChanges(draftRef.current))) {
        setNotice('Finish editing and select the card again before creating a note.');
        return;
      }
      const meta = extractCardMeta(card.text);
      const stem = sanitizeNoteStem(meta.cleanTitle);
      const existing = new Set(services.files.files().map((f) => f.toLowerCase()));
      const wanted = wsJoin(wsDirname(path), `${stem}.md`);
      const notePath = existing.has(wanted.toLowerCase())
        ? wsDuplicateName(wanted, (c) => existing.has(c.toLowerCase()))
        : wanted;
      const noteName = stripBoardExt(wsBasename(notePath));
      // The filename may be sanitized or deduplicated. Retain the original title,
      // links and metadata as well as every paragraph in the new note.
      const detail = noteName === meta.title ? meta.body : card.text;
      const noteBody = `# ${noteName}\n\n${detail ? `${detail}\n` : ''}`;
      const ok = await services.createNote(notePath, noteBody);
      if (!ok) return;

      // A path beside this board disambiguates duplicate basenames in other folders.
      const suffixTokens = [
        meta.dueDate ? `@{${meta.dueDate}}` : '',
        meta.dueTime ? `@@{${meta.dueTime}}` : '',
        ...meta.tags.map((t) => `#${t}`),
      ].filter(Boolean);
      const nextText = [extractedNoteLink(wsBasename(notePath)), ...suffixTokens].join(' ');
      if (!commitBoard(updateCard(board, lane.id, card.id, { text: nextText }))) {
        setNotice(`Created ${notePath}. The board changed, so the original card was left alone.`);
        return;
      }
      services.open(notePath);
    },
    [board, buffers, commitBoard, path, readOnly, services],
  );

  // ---- Menus ---------------------------------------------------------------
  const openLaneMenu = useCallback(
    (e: ReactMouseEvent, laneIdx: number) => {
      e.preventDefault();
      e.stopPropagation();
      const lane = board.lanes[laneIdx];
      if (!lane) return;
      const items: MenuEntry[] = readOnly
        ? []
        : [
            {
              label: 'Add a card',
              run: () => {
                startDraft({ kind: 'addCard', board, laneIdx, draft: '' });
              },
            },
            { label: 'Rename list', run: () => startDraft({ kind: 'editLane', board, laneIdx, draft: lane.title }) },
            { label: 'Insert list before', run: () => commitBoard(addLane(board, 'New List', laneIdx)) },
            { label: 'Insert list after', run: () => commitBoard(addLane(board, 'New List', laneIdx + 1)) },
            { sep: true, label: 'sep-1' },
            {
              label: 'Mark items in this list as complete',
              checked: lane.complete,
              run: () => commitBoard(toggleLaneComplete(board, lane.id)),
            },
            {
              label: lane.wipLimit ? `WIP limit (${lane.wipLimit})…` : 'Set WIP limit…',
              run: () => setWipLane({ laneIdx, draft: lane.wipLimit ? String(lane.wipLimit) : '' }),
            },
            { sep: true, label: 'sep-2' },
            { label: 'Sort by due date', run: () => commitBoard(sortLaneCards(board, lane.id, 'dueDate')) },
            { label: 'Sort A–Z', run: () => commitBoard(sortLaneCards(board, lane.id, 'alpha')) },
            { label: 'Sort incomplete first', run: () => commitBoard(sortLaneCards(board, lane.id, 'completedLast')) },
            { sep: true, label: 'sep-3' },
            { label: 'Archive completed cards', run: () => commitBoard(archiveLaneCards(board, lane.id, true)) },
            { label: 'Archive all cards', run: () => commitBoard(archiveLaneCards(board, lane.id, false)) },
            { label: 'Delete list', danger: true, run: () => commitBoard(deleteLane(board, lane.id)) },
          ];
      if (items.length === 0) return;
      const pos = clampMenu(e.clientX, e.clientY, items.length);
      setShowSettings(false);
      setMenu({ ...pos, items });
    },
    [board, commitBoard, readOnly, startDraft],
  );

  const openCardMenu = useCallback(
    (e: ReactMouseEvent, laneIdx: number, cardIdx: number) => {
      e.preventDefault();
      e.stopPropagation();
      const lane = board.lanes[laneIdx];
      const card = lane?.cards[cardIdx];
      if (!lane || !card || readOnly) return;
      const meta = extractCardMeta(card.text);
      const items: MenuEntry[] = [
        { label: 'Edit card', run: () => startDraft({ kind: 'editCard', board, laneIdx, cardIdx, draft: card.text }) },
        { label: meta.dueDate ? 'Change due date' : 'Set due date', run: () => setDatePicker({ laneIdx, cardIdx }) },
        ...(meta.dueDate
          ? [
              {
                label: 'Clear due date',
                run: () => commitBoard(updateCard(board, lane.id, card.id, { text: setCardDueDate(card.text, null) })),
              },
            ]
          : []),
        { label: 'New note from card', run: () => void createNoteFromCard(laneIdx, cardIdx) },
        { sep: true, label: 'sep-1' },
        { label: 'Move to top', run: () => commitBoard(moveCard(board, lane.id, card.id, lane.id, 0)) },
        { label: 'Move to bottom', run: () => commitBoard(moveCard(board, lane.id, card.id, lane.id, lane.cards.length)) },
        { label: 'Duplicate card', run: () => commitBoard(duplicateCard(board, lane.id, card.id)) },
        { sep: true, label: 'sep-2' },
        { label: 'Archive card', run: () => commitBoard(archiveCard(board, lane.id, card.id)) },
        { label: 'Delete card', danger: true, run: () => commitBoard(deleteCard(board, lane.id, card.id)) },
      ];
      const pos = clampMenu(e.clientX, e.clientY, items.length);
      setShowSettings(false);
      setMenu({ ...pos, items });
    },
    [board, commitBoard, createNoteFromCard, readOnly, startDraft],
  );

  // ---- Drag and Drop (cards + lanes) ---------------------------------------
  const dragRef = useRef<{ board: KanbanBoard; payload: DragPayload } | null>(null);
  const [draggingCard, setDraggingCard] = useState<{ laneIdx: number; cardIdx: number } | null>(null);
  const [cardDrop, setCardDrop] = useState<{ laneIdx: number; index: number } | null>(null);
  const [laneDropIdx, setLaneDropIdx] = useState<number | null>(null);

  const clearDrag = useCallback(() => {
    dragRef.current = null;
    setDraggingCard(null);
    setCardDrop(null);
    setLaneDropIdx(null);
  }, []);

  useEffect(() => {
    clearDrag();
    setMenu(null);
    setDatePicker(null);
    setWipLane(null);
  }, [board, clearDrag]);

  const onCardDragStart = useCallback(
    (e: DragEvent, laneIdx: number, cardIdx: number) => {
      if (readOnly) {
        e.preventDefault();
        return;
      }
      e.stopPropagation();
      const payload: DragPayload = { kind: 'card', laneIdx, cardIdx };
      dragRef.current = { board, payload };
      setDraggingCard({ laneIdx, cardIdx });
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(CARD_DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', board.lanes[laneIdx]?.cards[cardIdx]?.text ?? '');
    },
    [board, readOnly],
  );

  const onLaneDragStart = useCallback(
    (e: DragEvent, laneIdx: number) => {
      if (readOnly) {
        e.preventDefault();
        return;
      }
      const payload: DragPayload = { kind: 'lane', laneIdx };
      dragRef.current = { board, payload };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(LANE_DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', board.lanes[laneIdx]?.title ?? '');
    },
    [board, readOnly],
  );

  const onCardDragOver = useCallback((e: DragEvent, laneIdx: number, cardIdx: number) => {
    const active = dragRef.current?.payload;
    if (!active || active.kind !== 'card') return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    const index = after ? cardIdx + 1 : cardIdx;
    setCardDrop((prev) => (prev && prev.laneIdx === laneIdx && prev.index === index ? prev : { laneIdx, index }));
  }, []);

  const onLaneDragOver = useCallback((e: DragEvent, laneIdx: number) => {
    const active = dragRef.current?.payload;
    if (!active) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (active.kind === 'lane') {
      if (active.laneIdx !== laneIdx) setLaneDropIdx(laneIdx);
      return;
    }
    const targetLane = board.lanes[laneIdx];
    const endIndex = targetLane ? targetLane.cards.length : 0;
    setCardDrop((prev) => (prev && prev.laneIdx === laneIdx ? prev : { laneIdx, index: endIndex }));
  }, [board]);

  const onLaneDrop = useCallback(
    (e: DragEvent, targetLaneIdx: number) => {
      e.preventDefault();
      const drag = dragRef.current;
      const payload = drag?.board === board ? drag.payload : null;
      const dropHint = cardDrop;
      clearDrag();
      if (!payload || readOnly) return;

      const cur = board;
      if (payload.kind === 'lane') {
        if (payload.laneIdx !== targetLaneIdx) {
          commitBoard(moveLane(cur, payload.laneIdx, targetLaneIdx));
        }
        return;
      }

      const fromLane = cur.lanes[payload.laneIdx];
      const toLane = cur.lanes[targetLaneIdx];
      const card = fromLane?.cards[payload.cardIdx];
      if (!fromLane || !toLane || !card) return;
      const toIndex = dropHint && dropHint.laneIdx === targetLaneIdx ? dropHint.index : toLane.cards.length;
      commitBoard(moveCard(cur, fromLane.id, card.id, toLane.id, toIndex));
    },
    [board, cardDrop, clearDrag, commitBoard, readOnly],
  );

  // ---- Inline Markdown / Link Token Renderer -------------------------------
  const renderCardInline = useCallback(
    (line: string): ReactNode => {
      const tokens: ReactNode[] = [];
      const tokenRe = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*/g;
      let last = 0;
      let key = 0;
      for (const m of line.matchAll(tokenRe)) {
        if (m.index > last) tokens.push(<Fragment key={key++}>{line.slice(last, m.index)}</Fragment>);
        if (m[1] !== undefined) {
          const target = m[1].trim();
          const label = (m[2] ?? target).trim();
          tokens.push(
            <button
              key={key++}
              type="button"
              className="kb-link"
              data-testid="kanban-card-link"
              onClick={(e) => {
                e.stopPropagation();
                openCardLink('wiki', target);
              }}
            >
              {label}
            </button>,
          );
        } else if (m[3] !== undefined && m[4] !== undefined) {
          const label = m[3];
          const target = m[4];
          tokens.push(
            <button
              key={key++}
              type="button"
              className="kb-link"
              data-testid="kanban-card-link"
              onClick={(e) => {
                e.stopPropagation();
                openCardLink('md', target);
              }}
            >
              {label}
            </button>,
          );
        } else if (m[5] !== undefined) {
          tokens.push(
            <code key={key++} className="kb-code">
              {m[5]}
            </code>,
          );
        } else if (m[6] !== undefined) {
          tokens.push(<strong key={key++}>{m[6]}</strong>);
        } else if (m[7] !== undefined) {
          tokens.push(<del key={key++}>{m[7]}</del>);
        } else if (m[8] !== undefined) {
          tokens.push(<em key={key++}>{m[8]}</em>);
        }
        last = m.index + m[0].length;
      }
      if (last < line.length) tokens.push(<Fragment key={key}>{line.slice(last)}</Fragment>);
      return tokens;
    },
    [openCardLink],
  );

  const laneStyle: CSSProperties | undefined = layoutMode === 'board' ? { width: laneWidth } : undefined;

  return (
    <div
      ref={rootRef}
      className="kb-root"
      tabIndex={-1}
      data-testid="kanban-view"
      onKeyDown={onKeyDown}
    >
      {/* Top toolbar */}
      <div className="kb-bar">
        <div className="kb-bar__title-wrap">
          {editingTitle && services.renameFile ? (
            <input
              ref={titleInputRef}
              className="kb-title-input"
              data-testid="kanban-title-input"
              aria-label="Board title"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void commitTitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitTitle();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setTitleDraft(displayTitle);
                  setEditingTitle(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="kb-title"
              data-testid="kanban-title"
              title={services.renameFile ? 'Click to rename board' : displayTitle}
              onClick={() => services.renameFile && !readOnly && setEditingTitle(true)}
            >
              {displayTitle}
            </button>
          )}
          <span className="kb-stats" data-testid="kanban-stats">
            {`${stats.done} / ${stats.total} done`}
          </span>
        </div>

        <div className="kb-bar__controls">
          <div className="kb-search-wrap">
            <input
              type="text"
              className="kb-search"
              data-testid="kanban-search"
              placeholder="Filter cards…"
              aria-label="Filter cards"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button type="button" className="kb-search__clear" aria-label="Clear filter" onClick={() => setSearch('')}>
                ×
              </button>
            )}
          </div>

          <button
            type="button"
            className="kb-btn"
            data-testid="kanban-layout-toggle"
            disabled={readOnly}
            title="Switch between Board and List layout"
            onClick={() => updateSettings({ 'kanban-plugin': layoutMode === 'board' ? 'list' : 'board' })}
          >
            {layoutMode === 'board' ? 'List view' : 'Board view'}
          </button>

          <button
            type="button"
            className={`kb-btn${showArchive ? ' is-active' : ''}`}
            data-testid="kanban-archive-toggle"
            onClick={() => setShowArchive((v) => !v)}
          >
            {`Archive (${board.archive.length})`}
          </button>

          <div className="kb-settings-anchor" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={`kb-btn${showSettings ? ' is-active' : ''}`}
              data-testid="kanban-settings-toggle"
              aria-label="Board settings"
              title="Board settings"
              onClick={() => {
                setMenu(null);
                setShowSettings((v) => !v);
              }}
            >
              ⚙
            </button>
            {showSettings && (
              <div className="kb-popover" data-testid="kanban-settings-popover">
                <label className="kb-popover__row">
                  <span>Show checkboxes</span>
                  <input
                    type="checkbox"
                    checked={showCheckboxes}
                    disabled={readOnly}
                    onChange={(e) => updateSettings({ 'show-checkboxes': e.target.checked })}
                  />
                </label>
                <label className="kb-popover__col">
                  <span className="kb-popover__label">New cards insert at</span>
                  <select
                    className="kb-popover__select"
                    value={insertionMethod}
                    disabled={readOnly}
                    onChange={(e) => updateSettings({ 'new-card-insertion-method': e.target.value === 'prepend' ? 'prepend' : 'append' })}
                  >
                    <option value="append">Bottom of list</option>
                    <option value="prepend">Top of list</option>
                  </select>
                </label>
                {layoutMode === 'board' && (
                  <label className="kb-popover__col">
                    <span className="kb-popover__label">{`Lane width (${laneWidth}px)`}</span>
                    <input
                      type="range"
                      min={MIN_LANE_WIDTH}
                      max={MAX_LANE_WIDTH}
                      step={8}
                      value={laneWidth}
                      disabled={readOnly}
                      onChange={(e) => updateSettings({ 'lane-width': Number(e.target.value) })}
                    />
                  </label>
                )}
              </div>
            )}
          </div>

          {!readOnly && (
            <button
              type="button"
              className="kb-btn kb-btn--primary"
              data-testid="kanban-add-lane"
              onClick={() => {
                startDraft({ kind: 'addLane', board, draft: '' });
              }}
            >
              + Add a list
            </button>
          )}
        </div>
      </div>

      {readOnly && <div className="kb-readonly">This Kanban board is read-only.</div>}

      {notice && (
        <div className="kb-readonly kb-notice" role="status">
          <span>{notice}</span>
          <button type="button" className="kb-btn" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}
      {staleDraft && hasDraftChanges(staleDraft) && (
        <div className="kb-readonly kb-notice" role="alert" data-testid="kanban-draft-recovery">
          <span>The board changed. Copy your draft before editing the updated board.</span>
          <textarea className="kb-textarea" aria-label="Unapplied draft" readOnly value={staleDraft.draft} onFocus={(e) => e.target.select()} />
          <button type="button" className="kb-btn" onClick={() => setDraft(null)}>Discard draft</button>
        </div>
      )}

      {/* Optional tag filter strip */}
      {allTags.length > 0 && (
        <div className="kb-tags-bar" data-testid="kanban-tags-bar">
          <span className="kb-tags-bar__label">Tags:</span>
          {allTags.map((tag) => {
            const active = activeTag?.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                className={`kb-tag${active ? ' is-active' : ''}`}
                data-testid={`kanban-filter-tag-${tag}`}
                onClick={() => setActiveTag(active ? null : tag)}
              >
                {`#${tag}`}
              </button>
            );
          })}
          {activeTag && (
            <button type="button" className="kb-btn kb-btn--ghost" onClick={() => setActiveTag(null)}>
              Clear
            </button>
          )}
        </div>
      )}

      {/* Main Board / List + Optional Archive Drawer */}
      <div className="kb-body">
        <div className={`kb-board${layoutMode === 'list' ? ' kb-board--list' : ''}`} data-testid="kanban-board" data-layout={layoutMode}>
          {board.lanes.map((lane: KanbanLane, laneIdx: number) => {
            const overWip = Boolean(lane.wipLimit && lane.cards.length > lane.wipLimit);
            const isDropTarget = cardDrop?.laneIdx === laneIdx;
            const isLaneDrop = laneDropIdx === laneIdx;
            const visibleCards = lane.cards
              .map((card, cardIdx) => ({ card, cardIdx }))
              .filter(({ card, cardIdx }) => (editingCard?.laneIdx === laneIdx && editingCard.cardIdx === cardIdx) || cardMatches(card));

            return (
              <section
                key={laneIdx}
                className={`kb-lane${isDropTarget ? ' is-drop-target' : ''}${isLaneDrop ? ' is-lane-drop' : ''}${overWip ? ' is-over-wip' : ''}`}
                style={laneStyle}
                data-testid="kanban-lane"
                data-lane-title={lane.title}
                onDragOver={(e) => onLaneDragOver(e, laneIdx)}
                onDrop={(e) => onLaneDrop(e, laneIdx)}
              >
                {/* Lane Header */}
                <header
                  className="kb-lane__header"
                  draggable={!readOnly && editingLane?.laneIdx !== laneIdx}
                  onDragStart={(e) => onLaneDragStart(e, laneIdx)}
                  onDragEnd={clearDrag}
                  onContextMenu={(e) => openLaneMenu(e, laneIdx)}
                >
                  <span className="kb-lane__grip" aria-hidden="true">
                    ⋮⋮
                  </span>
                  {editingLane?.laneIdx === laneIdx ? (
                    <input
                      ref={editLaneInputRef}
                      className="kb-lane__title-input"
                      data-testid="kanban-lane-title-input"
                      value={editingLane.draft}
                      onChange={(e) => setDraft({ ...editingLane, draft: e.target.value })}
                      onBlur={() => { if (draftRef.current?.kind === 'editLane') saveDraft(); }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          saveDraft();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setDraft(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="kb-lane__title"
                      data-testid="kanban-lane-title"
                      title={lane.title}
                      onClick={() => !readOnly && startDraft({ kind: 'editLane', board, laneIdx, draft: lane.title })}
                    >
                      {lane.title}
                    </button>
                  )}
                  <span
                    className={`kb-lane__count${overWip ? ' is-over' : ''}`}
                    title={lane.wipLimit ? `${lane.cards.length} of ${lane.wipLimit} WIP limit` : `${lane.cards.length} cards`}
                  >
                    {lane.wipLimit ? `${lane.cards.length}/${lane.wipLimit}` : lane.cards.length}
                  </span>
                  {lane.complete && (
                    <span className="kb-lane__complete" title="Cards moved into this list are marked complete">
                      ✓
                    </span>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      className="kb-lane__icon-btn"
                      data-testid="kanban-lane-menu"
                      aria-label={`List actions for ${lane.title}`}
                      onClick={(e) => openLaneMenu(e, laneIdx)}
                    >
                      ⋯
                    </button>
                  )}
                </header>

                {/* Inline WIP Limit editor */}
                {wipLane?.laneIdx === laneIdx && (
                  <div className="kb-lane__wip-bar">
                    <span>WIP limit:</span>
                    <input
                      type="number"
                      min={0}
                      className="kb-lane__wip-input"
                      value={wipLane.draft}
                      autoFocus
                      onChange={(e) => setWipLane({ laneIdx, draft: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const n = Number(wipLane.draft);
                          commitBoard(setLaneWipLimit(board, lane.id, n > 0 ? n : undefined));
                          setWipLane(null);
                        } else if (e.key === 'Escape') {
                          setWipLane(null);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="kb-btn kb-btn--primary"
                      onClick={() => {
                        const n = Number(wipLane.draft);
                        commitBoard(setLaneWipLimit(board, lane.id, n > 0 ? n : undefined));
                        setWipLane(null);
                      }}
                    >
                      Set
                    </button>
                    <button type="button" className="kb-btn kb-btn--ghost" onClick={() => setWipLane(null)}>
                      Cancel
                    </button>
                  </div>
                )}

                {/* Cards list */}
                <div className="kb-lane__cards" data-testid="kanban-lane-cards">
                  {visibleCards.length === 0 ? (
                    <div className="kb-lane__empty">{query || activeTag ? 'No matching cards' : 'Drop cards here'}</div>
                  ) : (
                    visibleCards.map(({ card, cardIdx }) => {
                      const isEditing = editingCard?.laneIdx === laneIdx && editingCard?.cardIdx === cardIdx;
                      const isDragging = draggingCard?.laneIdx === laneIdx && draggingCard?.cardIdx === cardIdx;
                      const dropBefore = cardDrop?.laneIdx === laneIdx && cardDrop.index === cardIdx;
                      const dropAfter =
                        cardDrop?.laneIdx === laneIdx &&
                        cardDrop.index === cardIdx + 1 &&
                        cardIdx === lane.cards.length - 1;
                      const meta = extractCardMeta(card.text);
                      const status = meta.dueDate ? dueDateStatus(meta.dueDate) : null;
                      const showDateInput = datePicker?.laneIdx === laneIdx && datePicker?.cardIdx === cardIdx;

                      if (isEditing) {
                        return (
                          <div key={cardIdx} className="kb-card kb-editor" data-testid="kanban-card-editor">
                            <textarea
                              ref={editCardInputRef}
                              aria-label="Edit card text"
                              className="kb-textarea"
                              spellCheck
                              rows={Math.max(2, editingCard.draft.split('\n').length)}
                              value={editingCard.draft}
                              onChange={(e) => setDraft({ ...editingCard, draft: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                                  e.preventDefault();
                                  saveDraft();
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setDraft(null);
                                }
                              }}
                            />
                            <div className="kb-editor__actions">
                              <button type="button" className="kb-btn kb-btn--primary" onClick={() => saveDraft()}>
                                Save
                              </button>
                              <button type="button" className="kb-btn kb-btn--ghost" onClick={() => setDraft(null)}>
                                Cancel
                              </button>
                              <span className="kb-editor__hint">Shift+Enter newline</span>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <article
                          key={cardIdx}
                          className={`kb-card${highlight === card.id ? ' is-search-match' : ''}${card.checked ? ' is-checked' : ''}${isDragging ? ' is-dragging' : ''}${dropBefore ? ' is-drop-before' : ''}${dropAfter ? ' is-drop-after' : ''}`}
                          data-testid="kanban-card"
                          data-checked={String(card.checked)}
                          draggable={!readOnly}
                          onDragStart={(e) => onCardDragStart(e, laneIdx, cardIdx)}
                          onDragOver={(e) => onCardDragOver(e, laneIdx, cardIdx)}
                          onDragEnd={clearDrag}
                          onDoubleClick={() => !readOnly && startDraft({ kind: 'editCard', board, laneIdx, cardIdx, draft: card.text })}
                          onContextMenu={(e) => openCardMenu(e, laneIdx, cardIdx)}
                        >
                          <div className="kb-card__top">
                            {showCheckboxes && (
                              <input
                                type="checkbox"
                                className="kb-card__check"
                                data-testid="kanban-card-check"
                                checked={card.checked}
                                disabled={readOnly}
                                aria-label={`Mark "${meta.cleanTitle}" complete`}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  commitBoard(updateCard(board, lane.id, card.id, { checked: e.target.checked }))
                                }
                              />
                            )}
                            <div className="kb-card__title">{renderCardInline(meta.cleanTitle)}</div>
                            {!readOnly && (
                              <div className="kb-card__actions">
                                <button
                                  type="button"
                                  className="kb-card__action"
                                  title="Edit card"
                                  aria-label="Edit card"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startDraft({ kind: 'editCard', board, laneIdx, cardIdx, draft: card.text });
                                  }}
                                >
                                  ✎
                                </button>
                                <button
                                  type="button"
                                  className="kb-card__action"
                                  data-testid="kanban-card-menu"
                                  title="Card actions"
                                  aria-label="Card actions"
                                  onClick={(e) => openCardMenu(e, laneIdx, cardIdx)}
                                >
                                  ⋯
                                </button>
                              </div>
                            )}
                          </div>

                          {meta.body && (
                            <div className="kb-card__body">
                              {meta.body.split('\n').map((line, idx) => (
                                <div key={idx}>{renderCardInline(line)}</div>
                              ))}
                            </div>
                          )}

                          {(meta.dueDate || meta.tags.length > 0) && (
                            <div className="kb-card__meta">
                              {meta.dueDate && (
                                <button
                                  type="button"
                                  className={`kb-date${status === 'overdue' && !card.checked ? ' kb-date--overdue' : status === 'today' && !card.checked ? ' kb-date--today' : ''}`}
                                  data-testid="kanban-card-date"
                                  title="Click to change due date"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (!readOnly) setDatePicker({ laneIdx, cardIdx });
                                  }}
                                >
                                  {meta.dueTime ? `${meta.dueDate} ${meta.dueTime}` : meta.dueDate}
                                </button>
                              )}
                              {meta.tags.map((tag) => {
                                const isActive = activeTag?.toLowerCase() === tag.toLowerCase();
                                return (
                                  <button
                                    key={tag}
                                    type="button"
                                    className={`kb-tag${isActive ? ' is-active' : ''}`}
                                    data-testid="kanban-card-tag"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveTag(isActive ? null : tag);
                                    }}
                                  >
                                    {`#${tag}`}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {showDateInput && (
                            <div className="kb-date-picker" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="date"
                                className="kb-date-picker__input"
                                data-testid="kanban-date-input"
                                defaultValue={meta.dueDate ?? ''}
                                autoFocus
                                onChange={(e) => {
                                  const next = setCardDueDate(card.text, e.target.value || null);
                                  commitBoard(updateCard(board, lane.id, card.id, { text: next }));
                                  setDatePicker(null);
                                }}
                                onKeyDown={(e) => e.key === 'Escape' && setDatePicker(null)}
                              />
                              {meta.dueDate && (
                                <button
                                  type="button"
                                  className="kb-btn kb-btn--ghost"
                                  onClick={() => {
                                    commitBoard(updateCard(board, lane.id, card.id, { text: setCardDueDate(card.text, null) }));
                                    setDatePicker(null);
                                  }}
                                >
                                  Clear
                                </button>
                              )}
                              <button type="button" className="kb-btn kb-btn--ghost" onClick={() => setDatePicker(null)}>
                                ×
                              </button>
                            </div>
                          )}
                        </article>
                      );
                    })
                  )}
                </div>

                {/* Add a card footer */}
                {!readOnly && (
                  <div className="kb-lane__footer">
                    {addingCard?.laneIdx === laneIdx ? (
                      <div className="kb-editor">
                        <textarea
                          ref={newCardInputRef}
                          className="kb-textarea"
                          data-testid="kanban-new-card-input"
                          aria-label="New card text"
                          placeholder="Card title… (#tag, @{2026-12-31}, [[Note]])"
                          spellCheck
                          rows={2}
                          value={addingCard.draft}
                          onChange={(e) => setDraft({ ...addingCard, draft: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              saveDraft(true);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setDraft(null);
                            }
                          }}
                        />
                        <div className="kb-editor__actions">
                          <button
                            type="button"
                            className="kb-btn kb-btn--primary"
                            data-testid="kanban-new-card-submit"
                            onClick={() => saveDraft()}
                          >
                            Add card
                          </button>
                          <button
                            type="button"
                            className="kb-btn kb-btn--ghost"
                            onClick={() => {
                              setDraft(null);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="kb-lane__add-trigger"
                        data-testid="kanban-add-card"
                        onClick={() => {
                          startDraft({ kind: 'addCard', board, laneIdx, draft: '' });
                        }}
                      >
                        + Add a card
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}

          {/* Add a list column */}
          {!readOnly &&
            (addingLane ? (
              <div className="kb-add-lane">
                <input
                  ref={newLaneInputRef}
                  type="text"
                  className="kb-lane__title-input"
                  data-testid="kanban-new-lane-input"
                  placeholder="List title…"
                  value={activeDraft.draft}
                  onChange={(e) => setDraft({ ...activeDraft, draft: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      saveDraft();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setDraft(null);
                    }
                  }}
                />
                <div className="kb-editor__actions">
                  <button
                    type="button"
                    className="kb-btn kb-btn--primary"
                    data-testid="kanban-new-lane-submit"
                    onClick={() => saveDraft()}
                  >
                    Add list
                  </button>
                  <button
                    type="button"
                    className="kb-btn kb-btn--ghost"
                    onClick={() => {
                      setDraft(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="kb-add-lane__btn"
                onClick={() => {
                  startDraft({ kind: 'addLane', board, draft: '' });
                }}
              >
                + Add a list
              </button>
            ))}
        </div>

        {/* Archive Drawer */}
        {showArchive && (
          <aside className="kb-archive" data-testid="kanban-archive-panel" aria-label="Archived cards">
            <div className="kb-archive__header">
              <span className="kb-archive__title">{`Archive (${board.archive.length})`}</span>
              <div className="kb-editor__actions">
                {!readOnly && board.archive.length > 0 && (
                  <button
                    type="button"
                    className="kb-btn kb-btn--danger"
                    data-testid="kanban-archive-clear"
                    onClick={() => commitBoard(clearArchive(board))}
                  >
                    Clear
                  </button>
                )}
                <button type="button" className="kb-btn kb-btn--ghost" aria-label="Close archive" onClick={() => setShowArchive(false)}>
                  ×
                </button>
              </div>
            </div>
            <div className="kb-archive__list">
              {board.archive.length === 0 ? (
                <div className="kb-archive__empty">No archived cards.</div>
              ) : (
                board.archive.map((card, idx) => (
                  <div key={idx} className={`kb-archive__item${highlight === card.id ? ' is-search-match' : ''}`} data-testid="kanban-archive-item">
                    <div className="kb-archive__text">{renderCardInline(card.text)}</div>
                    {!readOnly && board.lanes.length > 0 && (
                      <div className="kb-editor__actions">
                        <button
                          type="button"
                          className="kb-btn"
                          data-testid="kanban-archive-restore"
                          onClick={() => commitBoard(restoreArchivedCard(board, card.id))}
                        >
                          {`Restore to ${board.lanes[0]!.title}`}
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Floating context menu */}
      {menu && (
        <div
          className="kb-menu"
          role="menu"
          data-testid="kanban-context-menu"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {menu.items.map((item) =>
            item.sep ? (
              <div key={item.label} className="kb-menu__sep" />
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className={`kb-menu__item${item.danger ? ' is-danger' : ''}`}
                onClick={() => {
                  setMenu(null);
                  item.run?.();
                }}
              >
                <span>{item.label}</span>
                {item.checked && <span aria-hidden="true">✓</span>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
