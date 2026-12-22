import { useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react';
import { Icon, type IconName } from '../styles/Icon';
import { useCompactBar } from '../styles/useCompactBar';

/**
 * Block: view-renderers. The formatting bar above the Rich and Markdown
 * editors: a paragraph-style menu (Normal, Heading 1–6, Code), marks, link,
 * lists, quote, horizontal line and table. Each editor supplies an adapter
 * that reads its selection and runs its own commands, so the bar is the same
 * in both views and the file gets the same Markdown either way.
 */
export type BlockStyle = 'paragraph' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'code';
export type MarkKind = 'bold' | 'italic' | 'strike' | 'code';
export type ListKind = 'bullet' | 'ordered' | 'check';

export interface FormatState {
  block: BlockStyle;
  marks: Readonly<Record<MarkKind, boolean>>;
  link: boolean;
  list: ListKind | null;
  quote: boolean;
  /** Whether a side note can go here. Absent where the editor has none. */
  note?: boolean;
}

export interface FormatAdapter {
  /** A cached snapshot: the same object until the selection or text changes. */
  state(): FormatState;
  subscribe(listener: () => void): () => void;
  setBlock(style: BlockStyle): void;
  toggleMark(mark: MarkKind): void;
  /** Links the selection (or inserts the address as linked text); an empty address removes the link. */
  setLink(url: string): void;
  toggleList(kind: ListKind): void;
  toggleQuote(): void;
  insertRule(): void;
  insertTable(): void;
  /** Puts a side note at the end of the selection. */
  addNote?(text: string): void;
  focus(): void;
}

export const EMPTY_FORMAT: FormatState = Object.freeze({
  block: 'paragraph',
  marks: Object.freeze({ bold: false, italic: false, strike: false, code: false }),
  link: false,
  list: null,
  quote: false,
});

const STYLES: { value: BlockStyle; label: string }[] = [
  { value: 'paragraph', label: 'Normal text' },
  { value: 'h1', label: 'Heading 1' },
  { value: 'h2', label: 'Heading 2' },
  { value: 'h3', label: 'Heading 3' },
  { value: 'h4', label: 'Heading 4' },
  { value: 'h5', label: 'Heading 5' },
  { value: 'h6', label: 'Heading 6' },
  { value: 'code', label: 'Code block' },
];

/** Keeps the editor's selection: a press on a bar button must not take focus. */
const keep = (e: ReactMouseEvent) => e.preventDefault();

const MOD = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';

export function FormatToolbar({ adapter }: { adapter: FormatAdapter }) {
  const { ref: barRef, compact } = useCompactBar();
  const moreId = useId();
  const state = useSyncExternalStore(adapter.subscribe, adapter.state);
  const [asking, setAsking] = useState<{ kind: 'link' | 'note'; value: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const extra = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asking) input.current?.focus();
  }, [asking?.kind]);

  const button = (key: IconName, title: string, active: boolean, run: () => void, disabled = false) => (
    <button
      key={key}
      type="button"
      className={`format-bar__button${active ? ' is-active' : ''}`}
      data-testid={`format-${key}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={keep}
      onClick={run}
    >
      <Icon name={key} />
    </button>
  );
  const sep = (key: string) => <span key={key} className="format-bar__sep" aria-hidden />;
  const finish = (value: string | null) => {
    const text = value?.trim();
    if (asking?.kind === 'note' && text && !state.note) return;
    setAsking(null);
    if (extra.current?.matches(':popover-open')) extra.current.hidePopover();
    if (text !== undefined) {
      if (asking?.kind === 'link') adapter.setLink(text);
      else if (text) adapter.addNote?.(text);
    }
    adapter.focus();
  };
  const ask = (kind: 'link' | 'note', label: string, placeholder: string) => (
    <input
      ref={input}
      className="format-bar__link"
      data-testid={`format-${kind}-input`}
      aria-label={label}
      placeholder={placeholder}
      value={asking?.value}
      onChange={(e) => setAsking({ kind, value: e.target.value })}
      onBlur={() => {
        // A note being written survives a look at the text, or a new place for the caret.
        if (kind === 'link') finish(null);
        else if (!asking?.value.trim()) setAsking(null);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        // Handled here only: the key must not reach the editor that takes focus back.
        if (e.key === 'Enter' || e.key === 'Escape') e.preventDefault();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        else if (e.key === 'Escape') finish(null);
      }}
    />
  );

  const styleMenu = (
    <select
      className="format-bar__style"
      data-testid="format-style"
      title="Paragraph style"
      aria-label="Paragraph style"
      value={state.block}
      onChange={(e) => {
        adapter.setBlock(e.target.value as BlockStyle);
        if (extra.current?.matches(':popover-open')) extra.current.hidePopover();
        adapter.focus();
      }}
    >
      {STYLES.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  );
  const secondary = (
    <>
      {button('strike', 'Strikethrough', state.marks.strike, () => adapter.toggleMark('strike'))}
      {button('code', 'Inline code', state.marks.code, () => adapter.toggleMark('code'))}
      {asking?.kind === 'link'
        ? ask('link', 'Link address', state.link ? 'New address, or empty to remove' : 'https://… then Enter')
        : button('link', state.link ? 'Edit or remove link' : 'Link', state.link, () => setAsking({ kind: 'link', value: '' }))}
      {adapter.addNote && (asking?.kind === 'note'
        ? ask('note', 'Side note', 'Write a side note, then Enter')
        : button('sideNote', 'Side note', false, () => setAsking({ kind: 'note', value: '' }), !state.note))}
    </>
  );

  return (
    <div ref={barRef} className="format-bar" role="toolbar" aria-label="Formatting" data-testid="format-bar" onMouseDown={(e) => e.target === e.currentTarget && keep(e)}>
      {!compact && styleMenu}
      {sep('s1')}
      {button('bold', `Bold (${MOD}B)`, state.marks.bold, () => adapter.toggleMark('bold'))}
      {button('italic', `Italic (${MOD}I)`, state.marks.italic, () => adapter.toggleMark('italic'))}
      {!compact && secondary}
      <button type="button" className="format-bar__button format-more" popoverTarget={moreId} title="More formatting" aria-label="More formatting" onMouseDown={keep}>
        <Icon name="more" />
      </button>
      <div ref={extra} className="format-extra" id={moreId} popover="auto" onClick={(e) => {
        const action = (e.target as Element).closest('button');
        if (action && !['format-link', 'format-sideNote'].includes(action.dataset.testid!) && e.currentTarget.matches(':popover-open')) {
          e.currentTarget.hidePopover();
          adapter.focus();
        }
      }}>
        {compact && styleMenu}
        {compact && secondary}
        {sep('s2')}
        {button('bullet', 'Bulleted list', state.list === 'bullet', () => adapter.toggleList('bullet'))}
        {button('ordered', 'Numbered list', state.list === 'ordered', () => adapter.toggleList('ordered'))}
        {button('check', 'Checklist', state.list === 'check', () => adapter.toggleList('check'))}
        {sep('s3')}
        {button('quote', 'Quote', state.quote, () => adapter.toggleQuote())}
        {button('rule', 'Horizontal line', false, () => adapter.insertRule())}
        {button('table', 'Insert table', false, () => adapter.insertTable())}
      </div>
    </div>
  );
}
