import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CanvasFileNode } from '../../../contracts/canvas';
import { mediaUrl } from '../../../contracts/media-protocol';
import type { WsPath } from '../../../contracts/paths';
import { toWsPath, wsBasename } from '../../../shared/workspace-path';
import { useBoard, type Preview } from '../context';
import { fileKindOf } from '../../../shared/file-kind';
import { renderMarkdown } from '../markdown';

const asWsPath = (file: string): WsPath | null => {
  try {
    return toWsPath(file);
  } catch {
    return null;
  }
};

/**
 * A JSON Canvas file node. Notes show a formatted preview, code a coloured
 * one, media streams through `canvas-file://`, web pages run live in their
 * Live Web frame and PDFs show in Chromium's viewer (Phase 5 decisions 30–32).
 * Live content takes input only while the card is entered. A missing target
 * keeps its place and offers Locate.
 */
export function FileCard({ node, entered }: { node: CanvasFileNode; entered: boolean }) {
  const board = useBoard();
  const path = asWsPath(node.file);
  const stat = useSyncExternalStore(board.files.subscribe, () => (path ? board.files.stat(path) : undefined));
  const name = path ? wsBasename(path) : node.file;
  const kind = fileKindOf(node.file);
  const missing = !path || !stat || stat.kind !== 'file';

  return (
    <div className="wb-file">
      <div className="wb-file__header" title={node.file}>
        <span className="wb-file__name">{name}</span>
        {!missing && kind === 'pdf' && (
          <button type="button" className="wb-file__action" data-no-drag data-testid="fit-pdf" title="Resize the card to show every page (or double-click a resize handle)" onClick={() => board.onFit(node.id)}>
            Fit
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
        // No `sandbox` attribute: a sandboxed frame cannot host the viewer (Phase 5 decision 17).
        // `navpanes=0`: no thumbnail sidebar, which the viewer opens in a wide frame, so the pages always fill the width (pdf-fit.ts).
        <div className="wb-file__body wb-file__live" data-card-body>
          <iframe className="wb-file__frame" src={`${mediaUrl(board.workspaceId, path, stat.mtimeMs)}#navpanes=0`} title={name} referrerPolicy="no-referrer" data-testid="card-pdf" />
        </div>
      ) : entered && (kind === 'note' || kind === 'text' || kind === 'csv') ? (
        // An entered note or .txt card is the rich editor (Phase 4 decision 12), a code card Monaco (Phase 3 decision 8), on the file's buffer.
        <div className="wb-file__body wb-file__editor" data-card-body data-testid="card-editor">
          {board.renderCardEditor(path)}
        </div>
      ) : kind === 'note' || kind === 'text' || kind === 'csv' ? (
        <TextPreview path={path} mtimeMs={stat.mtimeMs} as={kind === 'note' ? 'markdown' : /\.txt$/i.test(path) ? 'lines' : 'code'} />
      ) : (
        <div className="wb-file__body wb-file__body--center wb-file__placeholder" data-card-body>
          {kind === 'board' ? 'Board' : 'No preview'}
        </div>
      )}
    </div>
  );
}

function TextPreview({ path, mtimeMs, as }: { path: WsPath; mtimeMs: number; as: 'markdown' | 'lines' | 'code' }) {
  const { previews, workspaceId, files } = useBoard();
  const [preview, setPreview] = useState<Preview | undefined>(() => previews.get(path, mtimeMs));
  useEffect(() => {
    let live = true;
    const hit = previews.get(path, mtimeMs);
    if (hit) setPreview(hit);
    else void previews.load(path, mtimeMs).then((p) => live && setPreview(p));
    return () => {
      live = false;
    };
  }, [previews, path, mtimeMs]);

  if (!preview) return <div className="wb-file__body" data-card-body />;
  if (!preview.ok) {
    return (
      <div className="wb-file__body wb-file__body--center wb-file__placeholder" data-card-body>
        No preview
      </div>
    );
  }
  if (as === 'markdown') {
    return (
      <div className="wb-file__body rich-doc rich-doc--card" data-card-body>
        {renderMarkdown(preview.text, { boardPath: path, workspaceId, files })}
      </div>
    );
  }
  // A .txt note: one paragraph per line, as the rich editor shows it (Phase 4 decision 7).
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

/**
 * A code card (Phase 5 decision 32, ported from StrataCanvas `CodePreview.tsx`):
 * plain text at once, then the lines Monaco coloured in Code view's theme.
 */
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
            // Monaco's colorizer escapes the source text; its markup is only <span class="mtkN">.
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
