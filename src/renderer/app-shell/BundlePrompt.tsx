import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Bundle, BundleFile } from '../../contracts/context-bundler';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { api } from '../ipc';
import './bundle-prompt.css';

export interface BundlePromptProps {
  label: string;
  build(exclude: WsPath[], includeNeighbours?: boolean): Promise<Bundle>;
  onClose(): void;
  onCopied(): void;
}

interface Selection {
  exclude: Set<WsPath>;
  includeNeighbours: boolean;
}

const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const encoder = new TextEncoder();

/** Keep an unchecked file in place for keyboard navigation and re-inclusion. */
function sources(previous: BundleFile[], current: BundleFile[], excluded: Set<WsPath>) {
  const available = new Map(current.map((file) => [file.path, file]));
  const rows: BundleFile[] = [];
  for (const file of previous) {
    const updated = available.get(file.path);
    if (updated || excluded.has(file.path)) rows.push(updated ?? file);
    available.delete(file.path);
  }
  return rows.concat([...available.values()]);
}

const BundleSources = memo(function BundleSources({ files, selection, choose, bundle, showLinks }: {
  files: BundleFile[];
  selection: Selection;
  choose(next: Selection): void;
  bundle?: Bundle;
  showLinks: boolean;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const rows = files.filter((file) => (selection.includeNeighbours || file.role === 'start') && file.path.toLowerCase().includes(term));
  const toggle = (path: WsPath) => {
    const exclude = new Set(selection.exclude);
    if (exclude.has(path)) exclude.delete(path);
    else exclude.add(path);
    choose({ ...selection, exclude });
  };

  return (
    <section className="bundle-review__sources" aria-label="Bundle sources">
      <div className="bundle-review__bar">
        <h3>Sources</h3>
        {selection.exclude.size > 0 && (
          <button type="button" onClick={() => choose({ exclude: new Set(), includeNeighbours: true })}>Include all</button>
        )}
      </div>
      {showLinks && (
        <label className="bundle-review__links">
          <input type="checkbox" data-testid="bundle-neighbours" checked={selection.includeNeighbours}
            onChange={(e) => choose({ ...selection, includeNeighbours: e.target.checked })} />
          Include linked files
        </label>
      )}
      {(files.length > 1 || query) && (
        <input className="bundle-review__filter" type="search" aria-label="Filter files" placeholder="Filter files…"
          value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      <div className="bundle-review__list">
        {rows.map(({ path, role, unsaved, cut, bytes }) => {
          const included = !selection.exclude.has(path);
          return (
            <label key={path} className="bundle-review__file" title={path}>
              <input type="checkbox" checked={included} data-testid="bundle-file" data-path={path}
                aria-label={`Include ${path}`} onChange={() => toggle(path)} />
              <span>
                <strong>{wsBasename(path)}</strong>
                {wsDirname(path) && <small>{wsDirname(path)}</small>}
                <small>{included ? [
                  role === 'neighbour' && 'Linked', unsaved && 'Unsaved', cut && 'Excerpt', count(bytes, 'byte'),
                ].filter(Boolean).join(' · ') : 'Excluded'}</small>
              </span>
            </label>
          );
        })}
        {!rows.length && bundle && (
          <p>{term ? 'No files match this filter.' : bundle.cards ? 'This selection contains text cards.' : 'No files included.'}</p>
        )}
        {bundle && [
          { paths: bundle.leftOut, reason: 'omitted for size' },
          { paths: bundle.skipped, reason: 'unavailable or non-text' },
        ].map(({ paths, reason }) => paths.length > 0 && (
          <details key={reason}>
            <summary>{count(paths.length, 'file')} {reason}</summary>
            <ul>{paths.map((path) => <li key={path}>{path}</li>)}</ul>
          </details>
        ))}
      </div>
    </section>
  );
});

/** The preview is a local copy. Rebuilding from sources requires consent if it would undo edits. */
export function BundlePrompt({ label, build, onClose, onCopied }: BundlePromptProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const hintId = useId();
  const [selection, setSelection] = useState<Selection>(() => ({ exclude: new Set(), includeNeighbours: true }));
  const [proposed, setProposed] = useState<Selection | null>(null);
  const request = useMemo(() => ({ build, selection }), [build, selection]);
  const [result, setResult] = useState<{ request: typeof request; bundle?: Bundle; preview?: string; error?: string }>();
  const [files, setFiles] = useState<BundleFile[]>([]);
  const [showLinks, setShowLinks] = useState(false);
  const [text, setText] = useState('');
  const [hasSelection, setHasSelection] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState('');
  const loading = result?.request !== request;
  const bundle = loading ? undefined : result.bundle;
  const buildError = loading ? undefined : result.error;
  const edited = !!bundle && text !== result?.preview;
  const bytes = useMemo(() => encoder.encode(text).byteLength, [text]);
  const limit = behavior('bundleMaxBytes');
  const overBudget = !!bundle && bytes > limit;
  const hasContent = bundle && (edited || bundle.files.length || bundle.cards || bundle.relationships) && text.trim().length > 0;

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    heading.current?.focus();
    return () => modal.close();
  }, []);

  useLayoutEffect(() => {
    if (proposed) keepEditing.current?.focus();
  }, [proposed]);

  // Electron also changes selections via Edit > Select All and accessibility
  // actions, without a mouse-up or key-up event for React to observe.
  useLayoutEffect(() => {
    const el = editor.current;
    if (!el) return;
    const update = () => setHasSelection(el.selectionStart !== el.selectionEnd);
    el.addEventListener('select', update);
    el.addEventListener('selectionchange', update);
    return () => {
      el.removeEventListener('select', update);
      el.removeEventListener('selectionchange', update);
    };
  }, [bundle]);

  useEffect(() => {
    let active = true;
    setCopyError('');
    setHasSelection(false);
    // Defer until after StrictMode's mount check to avoid reading a large folder twice.
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const { exclude, includeNeighbours } = request.selection;
        const next = await request.build([...exclude], includeNeighbours);
        if (!active) return;
        setFiles((prev) => sources(prev, next.files, exclude));
        if (next.relationships || next.leftOut.length || next.files.some((file) => file.role === 'neighbour')) setShowLinks(true);
        // Textareas normalize line endings. Use the same string for initial
        // copy, redaction, reset and the displayed UTF-8 byte count.
        const preview = next.text.replace(/\r\n?/g, '\n');
        setText(preview);
        setResult({ request, bundle: next, preview });
      } catch (error) {
        if (active) setResult({ request, error: `Could not build the bundle. ${message(error)}` });
      }
    });
    return () => { active = false; };
  }, [request]);

  const choose = useCallback((next: Selection) => {
    if (edited) setProposed(next);
    else setSelection(next);
  }, [edited]);

  const dismissChange = () => {
    setProposed(null);
    requestAnimationFrame(() => editor.current?.focus());
  };

  const redact = () => {
    const el = editor.current;
    if (!el || el.selectionStart === el.selectionEnd) return;
    const start = el.selectionStart;
    const replacement = '[redacted]';
    // Browser selection offsets use the textarea's LF-normalized value, even for CRLF source files.
    setText(el.value.slice(0, start) + replacement + el.value.slice(el.selectionEnd));
    setHasSelection(false);
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(start + replacement.length, start + replacement.length));
  };

  const copy = async () => {
    if (!hasContent || copying || proposed) return;
    setCopying(true);
    setCopyError('');
    try {
      await api.invoke('bundle:copy', text);
    } catch (error) {
      setCopyError(`Could not copy to the clipboard. ${message(error)}`);
      setCopying(false);
      return;
    }
    if (dialog.current?.open) {
      onCopied();
      onClose();
    }
  };

  return (
    <dialog ref={dialog} className="bundle-review" data-testid="bundle-prompt" aria-labelledby={titleId} aria-modal="true"
      onCancel={(e) => {
        e.preventDefault();
        if (proposed) dismissChange();
        else if (!copying) onClose();
      }}>
      <header className="bundle-review__header">
        <div>
          <h2 ref={heading} tabIndex={-1} id={titleId}>Copy Context Bundle</h2>
          <p title={label}>{label}</p>
        </div>
        <div className="bundle-review__summary" data-testid="bundle-summary">
          {bundle && <>
            <strong>{count(bytes, 'byte')} · about {count(Math.ceil(text.length / 4), 'token')}</strong>
            <span>{[count(bundle.files.length, 'file'), bundle.cards > 0 && count(bundle.cards, 'text card'),
              bundle.relationships > 0 && count(bundle.relationships, 'relationship')].filter(Boolean).join(' · ')}</span>
          </>}
        </div>
      </header>

      <div className="bundle-review__body" inert={!!proposed || copying}>
        <BundleSources files={files} selection={proposed ?? selection} choose={choose} bundle={bundle} showLinks={showLinks} />
        <section className="bundle-review__preview" aria-label="Clipboard preview" aria-busy={loading}>
          <div className="bundle-review__bar">
            <h3>Preview {edited && <span>· Edited</span>}</h3>
            {bundle && <>
              <button type="button" data-testid="bundle-redact" disabled={!hasSelection} onMouseDown={(e) => e.preventDefault()} onClick={redact}>Redact selection</button>
              <button type="button" data-testid="bundle-reset" disabled={!edited}
                onClick={() => { setText(result?.preview ?? ''); setHasSelection(false); editor.current?.focus(); }}>Reset edits</button>
            </>}
          </div>
          {loading && <div className="bundle-review__status" role="status">Building preview…</div>}
          {buildError && <div className="bundle-review__status">
            <p role="alert" data-testid="bundle-error">{buildError}</p>
            <button type="button" onClick={() => setSelection({ ...selection })}>Retry</button>
          </div>}
          {bundle && <>
            <textarea ref={editor} aria-label="Bundle text" aria-describedby={hintId} data-testid="bundle-preview"
              spellCheck={false} autoCapitalize="off" autoCorrect="off" value={text}
              onChange={(e) => { setText(e.currentTarget.value); setCopyError(''); }}
              onSelect={(e) => setHasSelection(e.currentTarget.selectionStart !== e.currentTarget.selectionEnd)} />
            <p id={hintId}>Edit or redact this copy. Your original files stay unchanged.</p>
          </>}
        </section>
      </div>

      {proposed ? (
        <footer className="bundle-review__footer">
          <p role="alert">Changing files will replace your preview edits and redactions.</p>
          <button type="button" ref={keepEditing} onClick={dismissChange}>Keep editing</button>
          <button type="button" data-testid="bundle-rebuild" onClick={() => { setSelection(proposed); setProposed(null); heading.current?.focus(); }}>
            Rebuild preview
          </button>
        </footer>
      ) : (
        <footer className="bundle-review__footer">
          {copyError ? <p role="alert" data-testid="bundle-error">{copyError}</p> :
            overBudget ? <p role="status" className="bundle-review__warning">Over the {limit.toLocaleString()} byte target. Remove files or shorten the preview.</p> :
              <p>{bundle && !hasContent ? 'Include a file or add text before copying.' :
                selection.exclude.size || !selection.includeNeighbours ? 'Included notes may still mention excluded files. Check the preview before copying.' :
                  'Only the preview goes to your clipboard.'}</p>}
          <button type="button" disabled={copying} onClick={onClose}>Cancel</button>
          <button type="button" className="bundle-review__copy" data-testid="bundle-copy" disabled={!hasContent || copying} onClick={() => void copy()}>
            <svg aria-hidden="true" width="1.15em" height="1.15em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
              <rect x="8" y="8" width="13" height="13" rx="2" /><path d="M5 16H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v1" />
            </svg>
            {copying ? 'Copying…' : 'Copy to clipboard'}
          </button>
        </footer>
      )}
    </dialog>
  );
}
