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
  addCard,
  addLane,
  archiveCard,
  archiveLaneCards,
  clearArchive,
  deleteCard,
  deleteLane,
  dueDateStatus,
  duplicateCard,
  extractCardMeta,
  moveCard,
  moveLane,
  parseKanban,
  renameLane,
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
import { takeTitleFocus } from './reveal';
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
    .replace(/[\\/:*?"<>|]+/g, ' ')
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
  const boardRef = useRef(board);
  boardRef.current = board;

  const commitBoard = useCallback(
    (next: KanbanBoard) => {
      if (readOnly) return;
      commitEdit(serializeKanban(next));
    },
    [commitEdit, readOnly],
  );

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

  const layoutMode: 'board' | 'list' = board.settings['kanban-plugin'] === 'list' ? 'list' : 'board';
  const showCheckboxes = board.settings['show-checkboxes'] !== false;
  const insertionMethod: 'append' | 'prepend' = board.settings['new-card-insertion-method'] === 'prepend' ? 'prepend' : 'append';
  const rawLaneWidth = typeof board.settings['lane-width'] === 'number' ? board.settings['lane-width'] : DEFAULT_LANE_WIDTH;
  const laneWidth = Math.max(MIN_LANE_WIDTH, Math.min(MAX_LANE_WIDTH, rawLaneWidth));

  const updateSettings = useCallback(
    (patch: Partial<KanbanBoard['settings']>) => {
      const cur = boardRef.current;
      commitBoard({ ...cur, settings: { ...cur.settings, ...patch } });
    },
    [commitBoard],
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

  // ---- Inline Editing states (indexed so re-parse never breaks focus) ------
  const [addingCardLaneIdx, setAddingCardLaneIdx] = useState<number | null>(null);
  const [newCardDraft, setNewCardDraft] = useState('');
  const newCardInputRef = useRef<HTMLTextAreaElement>(null);

  const [editingCard, setEditingCard] = useState<{ laneIdx: number; cardIdx: number; draft: string } | null>(null);
  const editCardInputRef = useRef<HTMLTextAreaElement>(null);

  const [editingLane, setEditingLane] = useState<{ laneIdx: number; draft: string } | null>(null);
  const editLaneInputRef = useRef<HTMLInputElement>(null);

  const [addingLane, setAddingLane] = useState(false);
  const [newLaneDraft, setNewLaneDraft] = useState('');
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
        if (resolved) services.open(resolved);
        return;
      }
      // Wiki link: match by direct path first, then by Obsidian basename lookup.
      const files = services.files.files();
      const lower = target.trim().toLowerCase();
      const exact = files.find((f) => {
        const fl = f.toLowerCase();
        return fl === lower || fl === `${lower}.md`;
      });
      if (exact) {
        services.open(exact);
        return;
      }
      const key = wikiLookupKey(target);
      const match = files.find((f) => wikiKeys(f).includes(key));
      if (match) {
        services.open(match);
        return;
      }
      // If target doesn't exist yet, create it beside the board (Obsidian style).
      if (!readOnly) {
        const stem = sanitizeNoteStem(target);
        const targetPath = wsJoin(wsDirname(path), stem.toLowerCase().endsWith('.md') ? stem : `${stem}.md`);
        void services.createNote(targetPath, `# ${stripBoardExt(stem)}\n`).then((ok) => {
          if (ok) services.open(targetPath);
        });
      }
    },
    [path, readOnly, services],
  );

  // ---- Card & Lane actions -------------------------------------------------
  const submitNewCard = useCallback(
    (laneIdx: number, keepOpen: boolean) => {
      const trimmed = newCardDraft.trim();
      const lane = boardRef.current.lanes[laneIdx];
      if (!lane) return;
      if (trimmed) {
        commitBoard(addCard(boardRef.current, lane.id, trimmed));
        setNewCardDraft('');
      }
      if (!keepOpen) {
        setAddingCardLaneIdx(null);
        setNewCardDraft('');
      } else {
        requestAnimationFrame(() => newCardInputRef.current?.focus());
      }
    },
    [commitBoard, newCardDraft],
  );

  const commitCardEdit = useCallback(() => {
    if (!editingCard) return;
    const { laneIdx, cardIdx, draft } = editingCard;
    setEditingCard(null);
    const lane = boardRef.current.lanes[laneIdx];
    const card = lane?.cards[cardIdx];
    if (!lane || !card) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === card.text) return;
    commitBoard(updateCard(boardRef.current, lane.id, card.id, { text: trimmed }));
  }, [commitBoard, editingCard]);

  const commitLaneEdit = useCallback(() => {
    if (!editingLane) return;
    const { laneIdx, draft } = editingLane;
    setEditingLane(null);
    const lane = boardRef.current.lanes[laneIdx];
    if (!lane) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === lane.title) return;
    commitBoard(renameLane(boardRef.current, lane.id, trimmed));
  }, [commitBoard, editingLane]);

  const submitNewLane = useCallback(() => {
    const trimmed = newLaneDraft.trim();
    setAddingLane(false);
    setNewLaneDraft('');
    if (!trimmed) return;
    commitBoard(addLane(boardRef.current, trimmed));
  }, [commitBoard, newLaneDraft]);

  const createNoteFromCard = useCallback(
    async (laneIdx: number, cardIdx: number) => {
      const lane = boardRef.current.lanes[laneIdx];
      const card = lane?.cards[cardIdx];
      if (!lane || !card || readOnly) return;
      const meta = extractCardMeta(card.text);
      const stem = sanitizeNoteStem(meta.cleanTitle);
      const existing = new Set(services.files.files().map((f) => f.toLowerCase()));
      const wanted = wsJoin(wsDirname(path), `${stem}.md`);
      const notePath = existing.has(wanted.toLowerCase())
        ? wsDuplicateName(wanted, (c) => existing.has(c.toLowerCase()))
        : wanted;
      const noteName = stripBoardExt(wsBasename(notePath));
      const noteBody = `# ${noteName}\n\n${meta.body ? `${meta.body}\n` : ''}`;
      const ok = await services.createNote(notePath, noteBody);
      if (!ok) return;

      // Replace card title with `[[Note Name]]` while preserving due date, time, and tags.
      const suffixTokens = [
        meta.dueDate ? `@{${meta.dueDate}}` : '',
        meta.dueTime ? `@@{${meta.dueTime}}` : '',
        ...meta.tags.map((t) => `#${t}`),
      ].filter(Boolean);
      const nextText = [`[[${noteName}]]`, ...suffixTokens].join(' ');
      const curLane = boardRef.current.lanes[laneIdx];
      const curCard = curLane?.cards[cardIdx];
      if (curLane && curCard) {
        commitBoard(updateCard(boardRef.current, curLane.id, curCard.id, { text: nextText }));
      }
      services.open(notePath);
    },
    [commitBoard, path, readOnly, services],
  );

  // ---- Menus ---------------------------------------------------------------
  const openLaneMenu = useCallback(
    (e: ReactMouseEvent, laneIdx: number) => {
      e.preventDefault();
      e.stopPropagation();
      const lane = boardRef.current.lanes[laneIdx];
      if (!lane) return;
      const items: MenuEntry[] = readOnly
        ? []
        : [
            {
              label: 'Add a card',
              run: () => {
                setAddingCardLaneIdx(laneIdx);
                setNewCardDraft('');
              },
            },
            { label: 'Rename list', run: () => setEditingLane({ laneIdx, draft: lane.title }) },
            { label: 'Insert list before', run: () => commitBoard(addLane(boardRef.current, 'New List', laneIdx)) },
            { label: 'Insert list after', run: () => commitBoard(addLane(boardRef.current, 'New List', laneIdx + 1)) },
            { sep: true, label: 'sep-1' },
            {
              label: 'Mark items in this list as complete',
              checked: lane.complete,
              run: () => commitBoard(toggleLaneComplete(boardRef.current, lane.id)),
            },
            {
              label: lane.wipLimit ? `WIP limit (${lane.wipLimit})…` : 'Set WIP limit…',
              run: () => setWipLane({ laneIdx, draft: lane.wipLimit ? String(lane.wipLimit) : '' }),
            },
            { sep: true, label: 'sep-2' },
            { label: 'Sort by due date', run: () => commitBoard(sortLaneCards(boardRef.current, lane.id, 'dueDate')) },
            { label: 'Sort A–Z', run: () => commitBoard(sortLaneCards(boardRef.current, lane.id, 'alpha')) },
            { label: 'Sort incomplete first', run: () => commitBoard(sortLaneCards(boardRef.current, lane.id, 'completedLast')) },
            { sep: true, label: 'sep-3' },
            { label: 'Archive completed cards', run: () => commitBoard(archiveLaneCards(boardRef.current, lane.id, true)) },
            { label: 'Archive all cards', run: () => commitBoard(archiveLaneCards(boardRef.current, lane.id, false)) },
            { label: 'Delete list', danger: true, run: () => commitBoard(deleteLane(boardRef.current, lane.id)) },
          ];
      if (items.length === 0) return;
      const pos = clampMenu(e.clientX, e.clientY, items.length);
      setShowSettings(false);
      setMenu({ ...pos, items });
    },
    [commitBoard, readOnly],
  );

  const openCardMenu = useCallback(
    (e: ReactMouseEvent, laneIdx: number, cardIdx: number) => {
      e.preventDefault();
      e.stopPropagation();
      const lane = boardRef.current.lanes[laneIdx];
      const card = lane?.cards[cardIdx];
      if (!lane || !card || readOnly) return;
      const meta = extractCardMeta(card.text);
      const items: MenuEntry[] = [
        { label: 'Edit card', run: () => setEditingCard({ laneIdx, cardIdx, draft: card.text }) },
        { label: meta.dueDate ? 'Change due date' : 'Set due date', run: () => setDatePicker({ laneIdx, cardIdx }) },
        ...(meta.dueDate
          ? [
              {
                label: 'Clear due date',
                run: () => commitBoard(updateCard(boardRef.current, lane.id, card.id, { text: setCardDueDate(card.text, null) })),
              },
            ]
          : []),
        { label: 'New note from card', run: () => void createNoteFromCard(laneIdx, cardIdx) },
        { sep: true, label: 'sep-1' },
        { label: 'Move to top', run: () => commitBoard(moveCard(boardRef.current, lane.id, card.id, lane.id, 0)) },
        { label: 'Move to bottom', run: () => commitBoard(moveCard(boardRef.current, lane.id, card.id, lane.id, lane.cards.length)) },
        { label: 'Duplicate card', run: () => commitBoard(duplicateCard(boardRef.current, lane.id, card.id)) },
        { sep: true, label: 'sep-2' },
        { label: 'Archive card', run: () => commitBoard(archiveCard(boardRef.current, lane.id, card.id)) },
        { label: 'Delete card', danger: true, run: () => commitBoard(deleteCard(boardRef.current, lane.id, card.id)) },
      ];
      const pos = clampMenu(e.clientX, e.clientY, items.length);
      setShowSettings(false);
      setMenu({ ...pos, items });
    },
    [commitBoard, createNoteFromCard, readOnly],
  );

  // ---- Drag and Drop (cards + lanes) ---------------------------------------
  const dragRef = useRef<DragPayload | null>(null);
  const [draggingCard, setDraggingCard] = useState<{ laneIdx: number; cardIdx: number } | null>(null);
  const [cardDrop, setCardDrop] = useState<{ laneIdx: number; index: number } | null>(null);
  const [laneDropIdx, setLaneDropIdx] = useState<number | null>(null);

  const clearDrag = useCallback(() => {
    dragRef.current = null;
    setDraggingCard(null);
    setCardDrop(null);
    setLaneDropIdx(null);
  }, []);

  const onCardDragStart = useCallback(
    (e: DragEvent, laneIdx: number, cardIdx: number) => {
      if (readOnly) {
        e.preventDefault();
        return;
      }
      e.stopPropagation();
      const payload: DragPayload = { kind: 'card', laneIdx, cardIdx };
      dragRef.current = payload;
      setDraggingCard({ laneIdx, cardIdx });
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(CARD_DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', boardRef.current.lanes[laneIdx]?.cards[cardIdx]?.text ?? '');
    },
    [readOnly],
  );

  const onLaneDragStart = useCallback(
    (e: DragEvent, laneIdx: number) => {
      if (readOnly) {
        e.preventDefault();
        return;
      }
      const payload: DragPayload = { kind: 'lane', laneIdx };
      dragRef.current = payload;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(LANE_DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', boardRef.current.lanes[laneIdx]?.title ?? '');
    },
    [readOnly],
  );

  const onCardDragOver = useCallback((e: DragEvent, laneIdx: number, cardIdx: number) => {
    const active = dragRef.current;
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
    const active = dragRef.current;
    if (!active) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (active.kind === 'lane') {
      if (active.laneIdx !== laneIdx) setLaneDropIdx(laneIdx);
      return;
    }
    const targetLane = boardRef.current.lanes[laneIdx];
    const endIndex = targetLane ? targetLane.cards.length : 0;
    setCardDrop((prev) => (prev && prev.laneIdx === laneIdx ? prev : { laneIdx, index: endIndex }));
  }, []);

  const onLaneDrop = useCallback(
    (e: DragEvent, targetLaneIdx: number) => {
      e.preventDefault();
      let payload = dragRef.current;
      if (!payload) {
        const rawCard = e.dataTransfer.getData(CARD_DRAG_MIME);
        const rawLane = e.dataTransfer.getData(LANE_DRAG_MIME);
        try {
          if (rawCard) payload = JSON.parse(rawCard) as DragPayload;
          else if (rawLane) payload = JSON.parse(rawLane) as DragPayload;
        } catch {
          payload = null;
        }
      }
      const dropHint = cardDrop;
      clearDrag();
      if (!payload || readOnly) return;

      const cur = boardRef.current;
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
    [cardDrop, clearDrag, commitBoard, readOnly],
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
                setAddingLane(true);
                setNewLaneDraft('');
              }}
            >
              + Add a list
            </button>
          )}
        </div>
      </div>

      {readOnly && <div className="kb-readonly">This Kanban board is read-only.</div>}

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
              .filter(({ card }) => cardMatches(card));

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
                      onChange={(e) => setEditingLane({ laneIdx, draft: e.target.value })}
                      onBlur={commitLaneEdit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitLaneEdit();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setEditingLane(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="kb-lane__title"
                      data-testid="kanban-lane-title"
                      title={lane.title}
                      onClick={() => !readOnly && setEditingLane({ laneIdx, draft: lane.title })}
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
                          commitBoard(setLaneWipLimit(boardRef.current, lane.id, n > 0 ? n : undefined));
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
                        commitBoard(setLaneWipLimit(boardRef.current, lane.id, n > 0 ? n : undefined));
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
                              className="kb-textarea"
                              spellCheck
                              rows={Math.max(2, editingCard.draft.split('\n').length)}
                              value={editingCard.draft}
                              onChange={(e) => setEditingCard({ laneIdx, cardIdx, draft: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  commitCardEdit();
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingCard(null);
                                }
                              }}
                            />
                            <div className="kb-editor__actions">
                              <button type="button" className="kb-btn kb-btn--primary" onClick={commitCardEdit}>
                                Save
                              </button>
                              <button type="button" className="kb-btn kb-btn--ghost" onClick={() => setEditingCard(null)}>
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
                          className={`kb-card${card.checked ? ' is-checked' : ''}${isDragging ? ' is-dragging' : ''}${dropBefore ? ' is-drop-before' : ''}${dropAfter ? ' is-drop-after' : ''}`}
                          data-testid="kanban-card"
                          data-checked={String(card.checked)}
                          draggable={!readOnly}
                          onDragStart={(e) => onCardDragStart(e, laneIdx, cardIdx)}
                          onDragOver={(e) => onCardDragOver(e, laneIdx, cardIdx)}
                          onDragEnd={clearDrag}
                          onDoubleClick={() => !readOnly && setEditingCard({ laneIdx, cardIdx, draft: card.text })}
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
                                  commitBoard(updateCard(boardRef.current, lane.id, card.id, { checked: e.target.checked }))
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
                                    setEditingCard({ laneIdx, cardIdx, draft: card.text });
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
                                  commitBoard(updateCard(boardRef.current, lane.id, card.id, { text: next }));
                                  setDatePicker(null);
                                }}
                                onKeyDown={(e) => e.key === 'Escape' && setDatePicker(null)}
                              />
                              {meta.dueDate && (
                                <button
                                  type="button"
                                  className="kb-btn kb-btn--ghost"
                                  onClick={() => {
                                    commitBoard(updateCard(boardRef.current, lane.id, card.id, { text: setCardDueDate(card.text, null) }));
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
                    {addingCardLaneIdx === laneIdx ? (
                      <div className="kb-editor">
                        <textarea
                          ref={newCardInputRef}
                          className="kb-textarea"
                          data-testid="kanban-new-card-input"
                          placeholder="Card title… (#tag, @{2026-12-31}, [[Note]])"
                          spellCheck
                          rows={2}
                          value={newCardDraft}
                          onChange={(e) => setNewCardDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              submitNewCard(laneIdx, true);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setAddingCardLaneIdx(null);
                              setNewCardDraft('');
                            }
                          }}
                        />
                        <div className="kb-editor__actions">
                          <button
                            type="button"
                            className="kb-btn kb-btn--primary"
                            data-testid="kanban-new-card-submit"
                            onClick={() => submitNewCard(laneIdx, false)}
                          >
                            Add card
                          </button>
                          <button
                            type="button"
                            className="kb-btn kb-btn--ghost"
                            onClick={() => {
                              setAddingCardLaneIdx(null);
                              setNewCardDraft('');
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
                          setAddingCardLaneIdx(laneIdx);
                          setNewCardDraft('');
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
                  value={newLaneDraft}
                  onChange={(e) => setNewLaneDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      submitNewLane();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setAddingLane(false);
                      setNewLaneDraft('');
                    }
                  }}
                />
                <div className="kb-editor__actions">
                  <button
                    type="button"
                    className="kb-btn kb-btn--primary"
                    data-testid="kanban-new-lane-submit"
                    onClick={submitNewLane}
                  >
                    Add list
                  </button>
                  <button
                    type="button"
                    className="kb-btn kb-btn--ghost"
                    onClick={() => {
                      setAddingLane(false);
                      setNewLaneDraft('');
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
                  setAddingLane(true);
                  setNewLaneDraft('');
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
                    onClick={() => commitBoard(clearArchive(boardRef.current))}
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
                  <div key={idx} className="kb-archive__item" data-testid="kanban-archive-item">
                    <div className="kb-archive__text">{renderCardInline(card.text)}</div>
                    {!readOnly && board.lanes.length > 0 && (
                      <div className="kb-editor__actions">
                        <button
                          type="button"
                          className="kb-btn"
                          data-testid="kanban-archive-restore"
                          onClick={() => commitBoard(restoreArchivedCard(boardRef.current, card.id))}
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
