import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CanvasFileNode } from '../../../contracts/canvas';
import { mediaUrl } from '../../../contracts/media-protocol';
import type { WsPath } from '../../../contracts/paths';
import {
  delimiterForPath,
  parseDelimited,
  parseExcalidraw,
  parseJsonLinesTable,
  parseMermaid,
} from '../../../shared/binary-formats';
import { parseCanvas } from '../../../shared/canvas-format';
import { fileKindOf } from '../../../shared/file-kind';
import { isArticleMarkdown } from '../../../shared/article';
import { extractCardMeta, isObsidianKanbanMarkdown, parseKanban } from '../../../shared/kanban-format';
import { extensionOf } from '../../../shared/mime';
import { toWsPath, wsBasename } from '../../../shared/workspace-path';
import { isSticker } from '../sticker';
import { colorOf } from '../CanvasNode';
import { useBoard, type Preview } from '../context';
import { renderMarkdown } from '../markdown';

const asWsPath = (file: string): WsPath | null => {
  try {
    return toWsPath(file);
  } catch {
    return null;
  }
};

function formatCardBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A JSON Canvas file node. Supports rich visual previews across every file kind:
 * formatted notes, coloured code, live web pages, PDFs, images/video/audio,
 * nested `.canvas` spatial portals, mini CSV/JSONL tables, inline Excalidraw &
 * Mermaid diagrams, Jupyter notebooks, and structured summary badges for
 * SQLite, Office, 3D meshes, archives, fonts, and WASM binaries.
 */
export function FileCard({ node, entered }: { node: CanvasFileNode; entered: boolean }) {
  const board = useBoard();
  const path = asWsPath(node.file);
  const stat = useSyncExternalStore(board.files.subscribe, () => (path ? board.files.stat(path) : undefined));
  const name = path ? wsBasename(path) : node.file;
  const kind = fileKindOf(node.file);
  const ext = (extensionOf(node.file) ?? '').toUpperCase();
  const missing = !path || !stat || stat.kind !== 'file';
  const locked = node['x-locked'] === true;
  // A note card can show its note as a wiki article: chosen on the card, else when the note has `layout: article`.
  const note = !missing && kind === 'note' && !!board.renderArticle;
  const notePreview = useCardTextPreview(note ? path : null, stat?.mtimeMs ?? 0);
  const noteText = notePreview?.ok ? notePreview.text : null;
  const articleable = note && noteText !== null && !isObsidianKanbanMarkdown(noteText);
  const asArticle = articleable && !entered && (node['x-view'] === 'article' || (node['x-view'] !== 'markdown' && isArticleMarkdown(noteText)));

  return (
    <div className={!missing && isSticker(node.file, node['x-sticker']) ? 'wb-file wb-file--sticker' : 'wb-file'}>
      <div className="wb-file__header" title={node.file}>
        {locked && <span className="wb-file__lock" title="Card position locked">🔒</span>}
        <span className="wb-file__name">{name}</span>
        {!missing && kind === 'pdf' && (
          <button type="button" className="wb-file__action" data-no-drag data-testid="fit-pdf" title="Resize the card to show every page (or double-click a resize handle)" onClick={() => board.onFit(node.id)}>
            Fit
          </button>
        )}
        {articleable && !entered && (
          <button
            type="button"
            className="wb-file__action wb-file__view"
            data-no-drag
            data-testid="card-article-toggle"
            aria-pressed={asArticle}
            // On a Page, pressing a note card selects it, which opens its editor; switching views should not.
            onPointerDown={(e) => e.stopPropagation()}
            title={asArticle ? 'Show this note as Markdown' : 'Show this note as a wiki article'}
            onClick={() => board.onCardView(node.id, asArticle ? 'markdown' : 'article')}
          >
            Article
          </button>
        )}
        {!missing && (
          <button type="button" className="wb-file__action" data-no-drag onClick={() => board.onOpen(path)}>
            Open
          </button>
        )}
      </div>
      {missing ? (
        <div className="wb-file__body wb-file__body--center wb-file__missing" data-card-body>
          <span>Not found</span>
          <span className="wb-file__url">{node.file}</span>
          <button type="button" className="wb-file__action" data-no-drag onClick={() => board.onLocate(node.id)}>
            Locate…
          </button>
        </div>
      ) : kind === 'image' ? (
        <div className="wb-file__body wb-file__media" data-card-body>
          <img src={mediaUrl(board.workspaceId, path, stat.mtimeMs)} alt={name} draggable={false} decoding="async" />
        </div>
      ) : kind === 'video' ? (
        <div className="wb-file__body wb-file__media" data-card-body>
          <video src={mediaUrl(board.workspaceId, path, stat.mtimeMs)} preload="metadata" controls={entered} />
        </div>
      ) : kind === 'audio' ? (
        <div className="wb-file__body wb-file__body--center" data-card-body>
          <audio src={mediaUrl(board.workspaceId, path, stat.mtimeMs)} preload="metadata" controls />
        </div>
      ) : kind === 'html' ? (
        <div className="wb-file__body wb-file__live" data-card-body data-testid="card-page">
          {board.renderPage(path)}
        </div>
      ) : kind === 'pdf' ? (
        <div className="wb-file__body wb-file__live" data-card-body>
          <iframe className="wb-file__frame" src={`${mediaUrl(board.workspaceId, path, stat.mtimeMs)}#navpanes=0`} title={name} referrerPolicy="no-referrer" data-testid="card-pdf" />
        </div>
      ) : asArticle ? (
        <div className="wb-file__body wb-file__article" data-card-body>
          {board.renderArticle!(path, noteText)}
        </div>
      ) : kind === 'board' || kind === 'page' ? (
        <SubBoardPreview path={path} mtimeMs={stat.mtimeMs} />
      ) : kind === 'kanban' ? (
        <KanbanCardPreview path={path} mtimeMs={stat.mtimeMs} />
      ) : kind === 'diagram' ? (
        <DiagramCardPreview path={path} mtimeMs={stat.mtimeMs} />
      ) : entered && (kind === 'note' || kind === 'text' || kind === 'csv' || kind === 'notebook' || kind === 'data') ? (
        <div className="wb-file__body wb-file__editor" data-card-body data-testid="card-editor">
          {board.renderCardEditor(path)}
        </div>
      ) : kind === 'csv' ? (
        <CsvCardPreview path={path} mtimeMs={stat.mtimeMs} />
      ) : kind === 'note' || kind === 'text' || kind === 'notebook' || kind === 'data' ? (
        <TextPreview path={path} mtimeMs={stat.mtimeMs} as={kind === 'note' ? 'markdown' : /\.txt$/i.test(path) ? 'lines' : 'code'} />
      ) : (
        <div className="wb-file__body wb-file__body--center wb-file__rich-badge" data-card-body>
          <span className="wb-file__badge-pill">{ext || kind.toUpperCase()}</span>
          <span className="wb-file__badge-desc">
            {kind === 'sqlite'
              ? 'SQLite 3 Database'
              : kind === 'office'
                ? 'Office / E-Book Container'
                : kind === 'archive'
                  ? 'Compressed Archive'
                  : kind === 'model3d'
                    ? '3D Mesh Asset'
                    : kind === 'font'
                      ? 'Font Typeface'
                      : kind === 'wasm'
                        ? 'WebAssembly Module'
                        : 'Binary File'}
          </span>
          <span className="wb-file__url">{formatCardBytes(stat.size)}</span>
        </div>
      )}
    </div>
  );
}

function useCardTextPreview(path: WsPath | null, mtimeMs: number): Preview | undefined {
  const { previews } = useBoard();
  const [preview, setPreview] = useState<Preview | undefined>(() => (path ? previews.get(path, mtimeMs) : undefined));
  useEffect(() => {
    if (!path) return;
    let live = true;
    const hit = previews.get(path, mtimeMs);
    if (hit) setPreview(hit);
    else void previews.load(path, mtimeMs).then((p) => live && setPreview(p));
    return () => {
      live = false;
    };
  }, [previews, path, mtimeMs]);
  return preview;
}

/** Nested `.canvas` spatial portal: draws the sub-board's groups, colored cards, and edges. */
function SubBoardPreview({ path, mtimeMs }: { path: WsPath; mtimeMs: number }) {
  const preview = useCardTextPreview(path, mtimeMs);
  const parsed = useMemo(() => (preview?.ok ? parseCanvas(preview.text, { fileRefs: false }) : null), [preview]);

  if (!preview) return <div className="wb-file__body" data-card-body />;
  if (!parsed?.ok || parsed.canvas.data.nodes.length === 0) {
    return (
      <div className="wb-file__body wb-file__body--center wb-file__placeholder" data-card-body>
        Empty Board
      </div>
    );
  }

  const { nodes, edges } = parsed.canvas.data;
  const pad = 40;
  const minX = Math.min(...nodes.map((n) => n.x)) - pad;
  const minY = Math.min(...nodes.map((n) => n.y)) - pad;
  const maxX = Math.max(...nodes.map((n) => n.x + n.width)) + pad;
  const maxY = Math.max(...nodes.map((n) => n.y + n.height)) + pad;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div className="wb-file__body wb-file__portal" data-card-body>
      <svg className="wb-file__portal-svg" viewBox={`${minX} ${minY} ${Math.max(100, maxX - minX)} ${Math.max(80, maxY - minY)}`}>
        {edges.map((e) => {
          const a = nodeMap.get(e.fromNode);
          const b = nodeMap.get(e.toNode);
          if (!a || !b) return null;
          return (
            <line
              key={e.id}
              x1={a.x + a.width / 2}
              y1={a.y + a.height / 2}
              x2={b.x + b.width / 2}
              y2={b.y + b.height / 2}
              className="wb-file__portal-edge"
            />
          );
        })}
        {nodes.map((n) => (
          <rect
            key={n.id}
            x={n.x}
            y={n.y}
            width={n.width}
            height={n.height}
            rx={n.type === 'group' ? 14 : 8}
            className={n.type === 'group' ? 'wb-file__portal-group' : 'wb-file__portal-card'}
            style={n.color ? { stroke: colorOf(n.color) } : undefined}
          />
        ))}
      </svg>
    </div>
  );
}

function DiagramCardPreview({ path, mtimeMs }: { path: WsPath; mtimeMs: number }) {
  const preview = useCardTextPreview(path, mtimeMs);
  const parsed = useMemo(() => {
    if (!preview?.ok) return null;
    return path.toLowerCase().endsWith('.excalidraw') ? parseExcalidraw(preview.text) : parseMermaid(preview.text);
  }, [preview, path]);

  if (!preview) return <div className="wb-file__body" data-card-body />;
  if (!parsed) {
    return (
      <div className="wb-file__body wb-file__body--center wb-file__placeholder" data-card-body>
        Diagram
      </div>
    );
  }
  const { bounds, shapes } = parsed.diagram;
  return (
    <div className="wb-file__body wb-file__portal" data-card-body>
      <svg className="wb-file__portal-svg" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}>
        {shapes.map((s) => {
          if (s.kind === 'rect' || s.kind === 'ellipse' || s.kind === 'diamond') {
            return <rect key={s.id} x={s.x} y={s.y} width={s.width} height={s.height} rx="6" className="wb-file__portal-card" />;
          }
          if (s.points && s.points.length >= 2) {
            const d = s.points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${s.x + p.x} ${s.y + p.y}`).join(' ');
            return <path key={s.id} d={d} className="wb-file__portal-edge" />;
          }
          return null;
        })}
      </svg>
    </div>
  );
}

function KanbanCardPreview({ path, mtimeMs }: { path: WsPath; mtimeMs: number }) {
  const preview = useCardTextPreview(path, mtimeMs);
  if (!preview) return <div className="wb-file__body" data-card-body />;
  if (!preview.ok) {
    return (
      <div className="wb-file__body wb-file__body--center wb-file__placeholder" data-card-body>
        Kanban Board
      </div>
    );
  }
  return <KanbanMiniBoard text={preview.text} />;
}

function KanbanMiniBoard({ text }: { text: string }) {
  const board = useMemo(() => parseKanban(text), [text]);
  if (board.lanes.length === 0) {
    return (
      <div className="wb-file__body wb-file__body--center wb-file__placeholder" data-card-body>
        Empty Kanban Board
      </div>
    );
  }
  return (
    <div className="wb-file__body wb-file__kanban" data-card-body>
      {board.lanes.slice(0, 4).map((lane) => (
        <div key={lane.id} className="wb-file__kanban-lane">
          <div className="wb-file__kanban-head">
            <span>{lane.title}</span>
            <span className="wb-file__kanban-count">{lane.cards.length}</span>
          </div>
          <div className="wb-file__kanban-cards">
            {lane.cards.slice(0, 4).map((c) => (
              <div key={c.id} className={`wb-file__kanban-card${c.checked ? ' is-done' : ''}`}>
                {extractCardMeta(c.text).cleanTitle}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function CsvCardPreview({ path, mtimeMs }: { path: WsPath; mtimeMs: number }) {
  const preview = useCardTextPreview(path, mtimeMs);
  const rows = useMemo(() => {
    if (!preview?.ok) return [];
    const sep = delimiterForPath(path);
    const parsed = sep === 'jsonl' ? parseJsonLinesTable(preview.text).rows : parseDelimited(preview.text, sep);
    return parsed.slice(0, 8).map((r) => r.slice(0, 5));
  }, [preview, path]);

  if (!preview) return <div className="wb-file__body" data-card-body />;
  if (!preview.ok || rows.length === 0) {
    return (
      <div className="wb-file__body wb-file__body--center wb-file__placeholder" data-card-body>
        Empty Table
      </div>
    );
  }
  return (
    <div className="wb-file__body wb-file__mini-table-wrap" data-card-body>
      <table className="wb-file__mini-table">
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri}>
              {r.map((c, ci) => (ri === 0 ? <th key={ci}>{c}</th> : <td key={ci}>{c}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TextPreview({ path, mtimeMs, as }: { path: WsPath; mtimeMs: number; as: 'markdown' | 'lines' | 'code' }) {
  const { workspaceId, files } = useBoard();
  const preview = useCardTextPreview(path, mtimeMs);

  if (!preview) return <div className="wb-file__body" data-card-body />;
  if (!preview.ok) {
    return (
      <div className="wb-file__body wb-file__body--center wb-file__placeholder" data-card-body>
        No preview
      </div>
    );
  }
  if (as === 'markdown') {
    if (isObsidianKanbanMarkdown(preview.text)) {
      return <KanbanMiniBoard text={preview.text} />;
    }
    return (
      <div className="wb-file__body rich-doc rich-doc--card" data-card-body>
        {renderMarkdown(preview.text, { boardPath: path, workspaceId, files })}
      </div>
    );
  }
  if (as === 'lines') {
    return (
      <div className="wb-file__body rich-doc rich-doc--card" data-card-body>
        {preview.text.split(/\r?\n/).map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    );
  }
  return <CodePreview path={path} text={preview.text} />;
}

/** At most this many lines of a code card are coloured and drawn; a card never shows more. */
const MAX_CODE_LINES = 300;

function CodePreview({ path, text }: { path: WsPath; text: string }) {
  const { colorizeCode } = useBoard();
  const head = useMemo(() => text.split(/\r?\n/).slice(0, MAX_CODE_LINES), [text]);
  const [colored, setColored] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    setColored(null);
    colorizeCode(path, head.join('\n')).then(
      (lines) => live && lines.length === head.length && setColored(lines),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [colorizeCode, path, head]);

  return (
    <div className="wb-file__body wb-file__code" data-card-body data-colored={colored ? 'true' : undefined}>
      {colored
        ? colored.map((html, i) => (
            <div key={i} className="wb-file__code-line" dangerouslySetInnerHTML={{ __html: html || '&nbsp;' }} />
          ))
        : head.map((line, i) => (
            <div key={i} className="wb-file__code-line">
              {line || ' '}
            </div>
          ))}
    </div>
  );
}
