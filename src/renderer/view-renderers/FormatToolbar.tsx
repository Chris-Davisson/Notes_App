import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react';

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
  const state = useSyncExternalStore(adapter.subscribe, adapter.state);
  const [linking, setLinking] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (linking !== null) input.current?.focus();
  }, [linking !== null]);

  const button = (key: string, label: string, title: string, active: boolean, run: () => void, cls = '') => (
    <button
      key={key}
      type="button"
      className={`format-bar__button${active ? ' is-active' : ''}${cls ? ` ${cls}` : ''}`}
      data-testid={`format-${key}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      onMouseDown={keep}
      onClick={run}
    >
      {label}
    </button>
  );
  const sep = (key: string) => <span key={key} className="format-bar__sep" aria-hidden />;
  const finishLink = (url: string | null) => {
    setLinking(null);
    if (url !== null) adapter.setLink(url.trim());
    adapter.focus();
  };

  return (
    <div className="format-bar" role="toolbar" aria-label="Formatting" data-testid="format-bar" onMouseDown={(e) => e.target === e.currentTarget && keep(e)}>
      <select
        className="format-bar__style"
        data-testid="format-style"
        title="Paragraph style"
        value={state.block}
        onChange={(e) => {
          adapter.setBlock(e.target.value as BlockStyle);
          adapter.focus();
        }}
      >
        {STYLES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      {sep('s1')}
      {button('bold', 'B', `Bold (${MOD}B)`, state.marks.bold, () => adapter.toggleMark('bold'), 'format-bar__button--bold')}
      {button('italic', 'I', `Italic (${MOD}I)`, state.marks.italic, () => adapter.toggleMark('italic'), 'format-bar__button--italic')}
      {button('strike', 'S', 'Strikethrough', state.marks.strike, () => adapter.toggleMark('strike'), 'format-bar__button--strike')}
      {button('code', '</>', 'Inline code', state.marks.code, () => adapter.toggleMark('code'), 'format-bar__button--mono')}
      {linking === null ? (
        button('link', '🔗', state.link ? 'Edit or remove link' : 'Link', state.link, () => setLinking(''))
      ) : (
        <input
          ref={input}
          className="format-bar__link"
          data-testid="format-link-input"
          placeholder={state.link ? 'New address, or empty to remove' : 'https://… then Enter'}
          value={linking}
          onChange={(e) => setLinking(e.target.value)}
          onBlur={() => finishLink(null)}
          onKeyDown={(e) => {
            e.stopPropagation();
            // Handled here only: the key must not reach the editor that takes focus back.
            if (e.key === 'Enter' || e.key === 'Escape') e.preventDefault();
            if (e.key === 'Enter') finishLink(linking);
            else if (e.key === 'Escape') finishLink(null);
          }}
        />
      )}
      {sep('s2')}
      {button('bullet', '•≡', 'Bulleted list', state.list === 'bullet', () => adapter.toggleList('bullet'))}
      {button('ordered', '1≡', 'Numbered list', state.list === 'ordered', () => adapter.toggleList('ordered'))}
      {button('check', '☑', 'Checklist', state.list === 'check', () => adapter.toggleList('check'))}
      {sep('s3')}
      {button('quote', '❝', 'Quote', state.quote, () => adapter.toggleQuote())}
      {button('rule', '―', 'Horizontal line', false, () => adapter.insertRule())}
      {button('table', '⊞', 'Insert table', false, () => adapter.insertTable())}
    </div>
  );
}
