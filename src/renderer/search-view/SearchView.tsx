import { useEffect, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { SearchResult, SearchSnippet } from '../../contracts/text-index';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { api } from '../ipc';
import './search-view.css';

export interface SearchViewProps {
  /** Opens a file in the active pane, at a 1-based line when given. */
  onOpen(path: WsPath, line?: number): void;
  /** Each change focuses the input and selects the query (Mod+Shift+F). */
  focusTick: number;
  /** Escape in the input. */
  onLeave(): void;
}

/** Results asked for at once; snippets for the first of them. */
const RESULT_LIMIT = 200;
const SNIPPET_FILES = 30;

/** The query survives the tab being hidden and shown again. */
let lastQuery = '';

/**
 * Block: search-view (renderer). Search in the sidebar (Phase 6 decision 6):
 * results grouped by file with matching lines, newest query wins, a click opens
 * the file at the line and the results stay. Searching happens in the text
 * index's worker in main.
 */
export function SearchView({ onOpen, focusTick, onLeave }: SearchViewProps) {
  const [query, setQuery] = useState(lastQuery);
  const [result, setResult] = useState<(SearchResult & { query: string }) | null>(null);
  const [snippets, setSnippets] = useState<Record<string, SearchSnippet[]>>({});
  const [readyTick, setReadyTick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusTick]);
  useEffect(() => api.on('search:ready', () => setReadyTick((n) => n + 1)), []);

  useEffect(() => {
    lastQuery = query;
    const mine = ++seq.current;
    if (!query.trim()) {
      setResult(null);
      setSnippets({});
      return;
    }
    void api.invoke('search:query', query, RESULT_LIMIT).then((r) => {
      if (mine !== seq.current) return;
      setResult({ ...r, query });
      setSnippets({});
      const paths = r.hits.slice(0, SNIPPET_FILES).map((h) => h.path);
      if (paths.length) void api.invoke('search:snippets', query, paths).then((s) => mine === seq.current && setSnippets(s));
    });
  }, [query, readyTick]);

  const first = result?.hits[0];
  return (
    <div className="search-view" data-testid="search-view">
      <div className="search-view__bar">
        <input
          ref={input}
          className="search-view__input"
          data-testid="search-input"
          type="search"
          placeholder='Words, "a phrase", in:folder/'
          value={query}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && first) onOpen(first.path, snippets[first.path]?.[0]?.line);
            if (e.key === 'Escape') onLeave();
          }}
        />
        <span className="search-view__count" data-testid="search-count">
          {result ? `${result.total === 1 ? '1 file' : `${result.total.toLocaleString()} files`}${result.total > result.hits.length ? `, best ${result.hits.length}` : ''}${result.ready ? '' : ' (indexing…)'}` : ''}
        </span>
      </div>
      {/* data-query: the query the rows show; the searchFirstResults probe waits on it. */}
      <div className="search-view__results" data-query={result?.query ?? ''}>
        {result?.hits.map((hit) => (
          <div key={hit.path} className="search-view__file" data-testid="search-hit" data-path={hit.path}>
            <button type="button" className="search-view__path" onClick={() => onOpen(hit.path)} title={hit.path}>
              <span className="search-view__name">{wsBasename(hit.path)}</span>
              <span className="search-view__folder">{wsDirname(hit.path)}</span>
            </button>
            {snippets[hit.path]?.map((s) => (
              <button type="button" key={s.line} className="search-view__line" onClick={() => onOpen(hit.path, s.line)}>
                <span className="search-view__lineno">{s.line}</span>
                <span className="search-view__text">{highlight(s)}</span>
              </button>
            ))}
          </div>
        ))}
        {result && result.hits.length === 0 && <div className="search-view__empty">No matches</div>}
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
