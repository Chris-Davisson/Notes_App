import { useEffect, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { SearchResult, SearchSnippet } from '../../contracts/text-index';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { api } from '../ipc';
import './search-view.css';

export interface SearchViewProps {
  workspaceId: string;
  hasUnsaved: boolean;
  /** Opens the file and reveals a matching line or spatial item when known. */
  onOpen(path: WsPath, snippet?: SearchSnippet): void;
  autoFocus: boolean;
}

/** Results asked for at once; snippets for the first of them. */
const RESULT_LIMIT = 200;
const SNIPPET_FILES = 30;

/** Return to the chosen result without sharing a query across folders. */
const queries = new Map<string, { query: string; verifyAll: boolean; path?: WsPath; line?: number }>();

/**
 * Block: search-view (renderer). The Search tab (Phase 6 decision 6): results
 * grouped by file with matching lines, newest query wins, a click opens the
 * file at the line. Searching happens in the text index's worker in main.
 */
export function SearchView({ onOpen, autoFocus, workspaceId, hasUnsaved }: SearchViewProps) {
  const [query, setQuery] = useState(() => queries.get(workspaceId)?.query ?? '');
  const [verifyAll, setVerifyAll] = useState(() => queries.get(workspaceId)?.verifyAll ?? false);
  const [chosen, setChosen] = useState(() => queries.get(workspaceId));
  const selectedRow = useRef<HTMLDivElement>(null);
  const [response, setResult] = useState<(SearchResult & { query: string }) | null>(null);
  const result = response?.query === query ? response : null;
  const [error, setError] = useState('');
  const [snippets, setSnippets] = useState<Record<string, SearchSnippet[]>>({});
  const [readyTick, setReadyTick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  useEffect(() => api.on('search:ready', () => setReadyTick((n) => n + 1)), []);
  useEffect(() => api.on('search:failed', () => setReadyTick((n) => n + 1)), []);

  useEffect(() => {
    if (queries.get(workspaceId)?.query !== query) queries.set(workspaceId, { query, verifyAll });
    setError('');
    const mine = ++seq.current;
    if (!query.trim()) {
      setResult(null);
      setSnippets({});
      return;
    }
    void api.invoke('search:query', query, RESULT_LIMIT, verifyAll).then(async (r) => {
      if (mine !== seq.current) return;
      setResult({ ...r, query });
      setSnippets({});
      const paths = r.hits.slice(0, SNIPPET_FILES).map((h) => h.path);
      if (paths.length) {
        const lines = await api.invoke('search:snippets', query, paths);
        if (mine === seq.current) setSnippets(lines);
      }
    }).catch(() => {
      if (mine === seq.current) setError('Search could not finish. Try again.');
    });
    return () => { seq.current++; };
  }, [query, readyTick, verifyAll, workspaceId]);

  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: 'nearest' });
  }, [result, snippets]);

  const openMatch = async (path: WsPath, selected?: SearchSnippet) => {
    const token = seq.current;
    let snippet = selected;
    if (!snippet) {
      try {
        const lines = snippets[path] ?? (await api.invoke('search:snippets', query, [path]))[path];
        snippet = lines?.[0];
      } catch {
        // A match on the filename alone still opens the file.
      }
    }
    if (token !== seq.current) return;
    queries.set(workspaceId, { query, verifyAll, path, ...(snippet ? { line: snippet.line } : {}) });
    onOpen(path, snippet);
  };
  const first = result?.hits[0];
  return (
    <div className="search-view" data-testid="search-view">
      <div className="search-view__bar">
        <input
          ref={input}
          className="search-view__input"
          data-testid="search-input"
          type="search"
          aria-label="Search workspace"
          placeholder='Search the workspace: words, "a phrase", in:folder/'
          value={query}
          spellCheck={false}
          onChange={(e) => { setChosen(undefined); setVerifyAll(false); setQuery(e.target.value); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && first) void openMatch(first.path);
          }}
        />
        <span className="search-view__count" data-testid="search-count" role="status">
          {result?.unavailable ? 'Search unavailable' : result ? `${result.total === 1 ? '1 file' : `${result.total.toLocaleString()} files`}${result.partial ? ' so far' : ''}${result.total > result.hits.length ? `, best ${result.hits.length}` : ''}${result.ready ? '' : ' (indexing…)'}` : query.trim() && !error ? 'Searching…' : ''}
        </span>
      </div>
      {error && <div className="search-view__empty" role="alert">{error} <button className="app-shell__link" onClick={() => setReadyTick((n) => n + 1)}>Retry</button></div>}
      {result?.unavailable && <div className="search-view__empty" role="alert" data-testid="search-unavailable">
        Search stopped working and could not restart. <button className="app-shell__link" onClick={() => void api.invoke('search:retry').then(() => setReadyTick((n) => n + 1))}>Retry</button>
      </div>}
      {hasUnsaved && <div className="search-view__empty">Search uses saved files. Unsaved edits are excluded.</div>}
      {result?.partial && <div className="search-view__empty">
        Some files still need a phrase check. <button className="app-shell__link" onClick={() => { setResult(null); setVerifyAll(true); }}>Check all files</button>
      </div>}
      {/* data-query: the query the rows show; the searchFirstResults probe waits on it. */}
      <div className="search-view__results" data-query={result?.query ?? ''}>
        {result?.hits.map((hit) => (
          <div key={hit.path} ref={chosen?.path === hit.path ? selectedRow : null} className="search-view__file" data-testid="search-hit" data-path={hit.path}>
            <button type="button" className="search-view__path" aria-current={chosen?.path === hit.path} onClick={() => void openMatch(hit.path)} title={hit.path}>
              <span className="search-view__name">{wsBasename(hit.path)}</span>
              <span className="search-view__folder">{wsDirname(hit.path)}</span>
            </button>
            {snippets[hit.path]?.map((s) => (
              <button type="button" key={s.line} className="search-view__line" aria-current={chosen?.path === hit.path && chosen.line === s.line} onClick={() => void openMatch(hit.path, s)}>
                <span className="search-view__lineno">{s.target ? s.target.kind === 'edge' ? 'Link' : 'Card' : s.line}</span>
                <span className="search-view__text">{highlight(s)}</span>
              </button>
            ))}
          </div>
        ))}
        {result && !result.partial && result.ready && result.hits.length === 0 && <div className="search-view__empty">No matches</div>}
      </div>
    </div>
  );
}

function highlight(s: SearchSnippet) {
  const out: (string | React.ReactElement)[] = [];
  let at = 0;
  for (const [a, b] of s.ranges) {
    if (a > at) out.push(s.text.slice(at, a));
    out.push(<mark key={a}>{s.text.slice(a, b)}</mark>);
    at = b;
  }
  out.push(s.text.slice(at));
  return out;
}
