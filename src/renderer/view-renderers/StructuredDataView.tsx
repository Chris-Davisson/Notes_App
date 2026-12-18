import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type WheelEvent } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ViewServices } from '../../contracts/view-renderers';
import {
  parseEml,
  parseExcalidraw,
  parseGeoJson,
  parseIcs,
  parseMermaid,
  parseVcf,
} from '../../shared/binary-formats';
import { DEFAULT_CANVAS_FORMAT, serializeCanvas } from '../../shared/canvas-format';
import { extensionOf } from '../../shared/mime';
import { wsBasename, wsDirname, wsDuplicateName, wsJoin } from '../../shared/workspace-path';
import { SvgSequence, type SvgSequenceHandle } from './SvgSequence';
import { useBufferUndoRedo } from './undo-redo';

/**
 * Interactive studios for text-backed structured, notebook, vector, diagram,
 * calendar, contact, and email formats (.json, .geojson, .ipynb, .svg,
 * .excalidraw, .mermaid/.mmd, .ics, .vcf, .eml).
 */

function useLiveBufferText(
  path: WsPath,
  services: ViewServices,
  viewKey?: string,
): { text: string; readOnly: boolean; edit(next: string, coalesce?: boolean): void; onKeyDown(e: ReactKeyboardEvent): void } {
  const { buffers } = services;
  const [text, setText] = useState(() => buffers.get(path)?.text ?? '');
  const readOnly = buffers.get(path)?.state === 'readOnly';
  const { commitEdit, onKeyDown } = useBufferUndoRedo(path, buffers, viewKey);
  useEffect(() => {
    setText(buffers.get(path)?.text ?? '');
    return buffers.subscribe(path, (e) => {
      if (e.type === 'reloaded' || e.type === 'changed') setText(buffers.get(path)?.text ?? '');
    });
  }, [buffers, path]);
  return {
    text,
    readOnly,
    edit: (next: string, coalesce = false) => {
      if (!readOnly) commitEdit(next, coalesce);
    },
    onKeyDown,
  };
}

export function StructuredDataView({ path, services, viewKey }: { path: WsPath; services: ViewServices; viewKey?: string }) {
  const ext = (extensionOf(path) ?? '').toLowerCase();
  if (ext === 'ipynb') return <NotebookStudio path={path} services={services} viewKey={viewKey} />;
  if (ext === 'svg') return <SvgStudio path={path} services={services} />;
  if (ext === 'excalidraw' || ext === 'mermaid' || ext === 'mmd') return <DiagramStudio path={path} ext={ext} services={services} />;
  if (ext === 'ics') return <CalendarStudio path={path} services={services} />;
  if (ext === 'vcf') return <ContactsStudio path={path} services={services} />;
  if (ext === 'eml') return <EmailStudio path={path} services={services} />;
  return <JsonGeoStudio path={path} services={services} viewKey={viewKey} />;
}

/* ---------------------------------------------------------------- JSON & GeoJSON Studio */

function setAtPath(root: unknown, pathSegs: readonly (string | number)[], nextVal: unknown): unknown {
  if (pathSegs.length === 0) return nextVal;
  const [head, ...rest] = pathSegs;
  if (Array.isArray(root) && typeof head === 'number') {
    const copy = root.slice();
    copy[head] = setAtPath(copy[head], rest, nextVal);
    return copy;
  }
  if (typeof root === 'object' && root !== null) {
    const copy = { ...(root as Record<string, unknown>) };
    copy[String(head)] = setAtPath(copy[String(head)], rest, nextVal);
    return copy;
  }
  return root;
}

function deleteAtPath(root: unknown, pathSegs: readonly (string | number)[]): unknown {
  if (pathSegs.length === 0) return root;
  if (pathSegs.length === 1) {
    const k = pathSegs[0]!;
    if (Array.isArray(root) && typeof k === 'number') return root.filter((_, i) => i !== k);
    if (typeof root === 'object' && root !== null) {
      const copy = { ...(root as Record<string, unknown>) };
      delete copy[String(k)];
      return copy;
    }
    return root;
  }
  const [head, ...rest] = pathSegs;
  if (Array.isArray(root) && typeof head === 'number') {
    const copy = root.slice();
    copy[head] = deleteAtPath(copy[head], rest);
    return copy;
  }
  if (typeof root === 'object' && root !== null) {
    const copy = { ...(root as Record<string, unknown>) };
    copy[String(head)] = deleteAtPath(copy[String(head)], rest);
    return copy;
  }
  return root;
}

function parseSmartScalar(raw: string): unknown {
  const t = raw.trim();
  if (t === 'null') return null;
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try {
      return JSON.parse(t);
    } catch {
      return raw;
    }
  }
  return raw;
}

function JsonGeoStudio({ path, services, viewKey }: { path: WsPath; services: ViewServices; viewKey?: string }) {
  const { text, readOnly, edit, onKeyDown } = useLiveBufferText(path, services, viewKey);
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: JSON.parse(text) as unknown };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  }, [text]);

  const geo = useMemo(() => (parsed.ok ? parseGeoJson(parsed.value) : null), [parsed]);
  const [tab, setTab] = useState<'tree' | 'map'>('tree');
  const [query, setQuery] = useState('');
  const [selectedFeature, setSelectedFeature] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string>('$');

  useEffect(() => {
    if (geo && path.toLowerCase().endsWith('.geojson')) setTab('map');
  }, [geo, path]);

  if (!parsed.ok) {
    return (
      <div className="media-view--message">
        <strong>Invalid JSON</strong>
        <span>{parsed.error}</span>
      </div>
    );
  }

  const indent = /\n([ \t]+)\S/.exec(text)?.[1] ?? '  ';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const applyValue = (nextRoot: unknown) => {
    const out = JSON.stringify(nextRoot, null, indent).replace(/\n/g, eol) + eol;
    edit(out);
  };

  return (
    <div className="studio" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="studio__toolbar">
        <span className="studio__badge">{geo ? 'GeoJSON' : 'JSON'}</span>
        {geo && (
          <div className="studio__tabs">
            <button type="button" className={`studio__tab${tab === 'map' ? ' is-active' : ''}`} onClick={() => setTab('map')}>
              Vector Map ({geo.featureCount})
            </button>
            <button type="button" className={`studio__tab${tab === 'tree' ? ' is-active' : ''}`} onClick={() => setTab('tree')}>
              Data Tree
            </button>
          </div>
        )}
        {tab === 'tree' && (
          <input className="studio__input" type="search" placeholder="Filter keys or values…" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        <span className="studio__meta">{selectedPath}</span>
      </div>

      {tab === 'map' && geo ? (
        <div className="studio__split">
          <div className="studio__canvas-wrap">
            <svg className="studio__vector" viewBox="-40 -40 880 880">
              {geo.features.map((f) => (
                <g
                  key={f.id}
                  className={`studio__geo-feature${selectedFeature === f.id ? ' is-selected' : ''}`}
                  onClick={() => setSelectedFeature(f.id)}
                >
                  {f.svgPaths.map((d, idx) => (
                    <path key={idx} d={d} />
                  ))}
                  {f.points.map((pt, idx) => (
                    <circle key={idx} cx={pt.x} cy={pt.y} r="6" />
                  ))}
                </g>
              ))}
            </svg>
          </div>
          <aside className="studio__inspector">
            <div className="studio__section-title">Features ({geo.featureCount})</div>
            <div className="studio__list">
              {geo.features.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`studio__list-item${selectedFeature === f.id ? ' is-active' : ''}`}
                  onClick={() => setSelectedFeature(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {selectedFeature && (
              <div className="studio__kv">
                {Object.entries(geo.features.find((x) => x.id === selectedFeature)?.properties ?? {}).map(([k, v]) => (
                  <div key={k} className="studio__kv-row">
                    <span>{k}</span>
                    <code>{v}</code>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      ) : (
        <div className="studio__scroll">
          <JsonNodeView
            name="$"
            value={parsed.value}
            segs={[]}
            depth={0}
            query={query.trim().toLowerCase()}
            readOnly={readOnly}
            onSelectPath={setSelectedPath}
            onUpdate={(segs, nextVal) => applyValue(setAtPath(parsed.value, segs, nextVal))}
            onDelete={(segs) => applyValue(deleteAtPath(parsed.value, segs))}
          />
        </div>
      )}
    </div>
  );
}

function JsonNodeView({
  name,
  value,
  segs,
  depth,
  query,
  readOnly,
  onSelectPath,
  onUpdate,
  onDelete,
}: {
  name: string;
  value: unknown;
  segs: (string | number)[];
  depth: number;
  query: string;
  readOnly: boolean;
  onSelectPath(p: string): void;
  onUpdate(segs: (string | number)[], nextVal: unknown): void;
  onDelete(segs: (string | number)[]): void;
}) {
  const [open, setOpen] = useState(depth < 2);
  const [editing, setEditing] = useState<string | null>(null);
  const [addingKey, setAddingKey] = useState<string | null>(null);

  const jsonPath = segs.reduce<string>((acc, s) => (typeof s === 'number' ? `${acc}[${s}]` : `${acc}.${s}`), '$');
  const isObj = typeof value === 'object' && value !== null;

  const matchesQuery = useMemo(() => {
    if (!query) return true;
    if (name.toLowerCase().includes(query)) return true;
    try {
      return JSON.stringify(value).toLowerCase().includes(query);
    } catch {
      return false;
    }
  }, [name, value, query]);

  if (!matchesQuery) return null;

  if (!isObj) {
    const display = typeof value === 'string' ? `"${value}"` : String(value);
    const commit = () => {
      if (editing === null) return;
      const draft = editing;
      setEditing(null);
      onUpdate(segs, typeof value === 'string' && !/^(?:true|false|null|-?\d)/.test(draft) ? draft : parseSmartScalar(draft));
    };
    return (
      <div className="json-tree__leaf" onClick={() => onSelectPath(jsonPath)}>
        <span className="json-tree__key">{name}:</span>
        {editing !== null ? (
          <input
            className="studio__input"
            autoFocus
            value={editing}
            onChange={(e) => setEditing(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              else if (e.key === 'Escape') setEditing(null);
            }}
          />
        ) : (
          <span
            className={`json-tree__val json-tree__val--${value === null ? 'null' : typeof value}`}
            onDoubleClick={() => !readOnly && setEditing(typeof value === 'string' ? value : String(value))}
            title={readOnly ? undefined : 'Double-click to edit'}
          >
            {display}
          </span>
        )}
        {!readOnly && segs.length > 0 && (
          <button type="button" className="json-tree__action" onClick={() => onDelete(segs)} title="Remove">
            ×
          </button>
        )}
      </div>
    );
  }

  const entries = Array.isArray(value)
    ? value.map((v, idx) => [String(idx), v, idx] as const)
    : Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, v, k] as const);

  return (
    <div className="json-tree__branch">
      <div className="json-tree__header" onClick={() => onSelectPath(jsonPath)}>
        <button type="button" className="json-tree__toggle" onClick={() => setOpen((o) => !o)}>
          {open || Boolean(query) ? '▾' : '▸'}
        </button>
        <span className="json-tree__key">{name}</span>
        <span className="studio__meta">{Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}</span>
        {!readOnly && (
          <button
            type="button"
            className="json-tree__action"
            onClick={() => {
              if (Array.isArray(value)) onUpdate(segs, [...value, '']);
              else setAddingKey('');
            }}
            title={Array.isArray(value) ? 'Append item' : 'Add property'}
          >
            +
          </button>
        )}
        {!readOnly && segs.length > 0 && (
          <button type="button" className="json-tree__action" onClick={() => onDelete(segs)} title="Remove">
            ×
          </button>
        )}
      </div>
      {addingKey !== null && !Array.isArray(value) && (
        <div className="json-tree__children">
          <input
            className="studio__input"
            autoFocus
            placeholder="newKey: value (then Enter)"
            value={addingKey}
            onChange={(e) => setAddingKey(e.target.value)}
            onBlur={() => setAddingKey(null)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setAddingKey(null);
              if (e.key === 'Enter' && addingKey.trim()) {
                const colon = addingKey.indexOf(':');
                const k = (colon >= 0 ? addingKey.slice(0, colon) : addingKey).trim();
                const rawV = colon >= 0 ? addingKey.slice(colon + 1).trim() : '';
                setAddingKey(null);
                if (k) onUpdate([...segs, k], rawV ? parseSmartScalar(rawV) : '');
              }
            }}
          />
        </div>
      )}
      {(open || Boolean(query)) && (
        <div className="json-tree__children">
          {entries.slice(0, 400).map(([label, child, seg]) => (
            <JsonNodeView
              key={label}
              name={label}
              value={child}
              segs={[...segs, seg]}
              depth={depth + 1}
              query={query}
              readOnly={readOnly}
              onSelectPath={onSelectPath}
              onUpdate={onUpdate}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Jupyter Notebook (.ipynb) */

interface NotebookCell {
  id?: string;
  cell_type: 'markdown' | 'code' | 'raw';
  source: string[] | string;
  execution_count?: number | null;
  outputs?: Record<string, unknown>[];
  metadata?: Record<string, unknown>;
}

const joinLines = (v: unknown): string => (Array.isArray(v) ? v.map(String).join('') : typeof v === 'string' ? v : '');
const toSourceLines = (s: string): string[] => {
  const parts = s.split('\n');
  return parts.map((line, i) => (i < parts.length - 1 ? `${line}\n` : line));
};

function NotebookStudio({ path, services, viewKey }: { path: WsPath; services: ViewServices; viewKey?: string }) {
  const { text, readOnly, edit, onKeyDown } = useLiveBufferText(path, services, viewKey);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);

  const parsed = useMemo(() => {
    try {
      const nb = JSON.parse(text || '{"cells":[],"nbformat":4,"nbformat_minor":5,"metadata":{}}') as {
        cells?: NotebookCell[];
        metadata?: { kernelspec?: { display_name?: string; language?: string } };
      };
      return { ok: true as const, raw: nb, cells: Array.isArray(nb.cells) ? nb.cells : [] };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  }, [text]);

  if (!parsed.ok) {
    return (
      <div className="media-view--message">
        <strong>Invalid Notebook JSON</strong>
        <span>{parsed.error}</span>
      </div>
    );
  }

  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const saveCells = (cells: NotebookCell[], coalesce = false) => {
    const next = { ...parsed.raw, cells };
    edit(`${JSON.stringify(next, null, 1).replace(/\n/g, eol)}${eol}`, coalesce);
  };

  const addCell = (cellType: 'code' | 'markdown') => {
    const next: NotebookCell =
      cellType === 'code'
        ? { cell_type: 'code', execution_count: null, metadata: {}, outputs: [], source: [''] }
        : { cell_type: 'markdown', metadata: {}, source: ['## Note'] };
    const updated = [...parsed.cells, next];
    saveCells(updated);
    setEditingIdx(updated.length - 1);
  };

  const updateCellSource = (idx: number, src: string) => {
    const copy = parsed.cells.slice();
    const cur = copy[idx];
    if (!cur) return;
    copy[idx] = { ...cur, source: toSourceLines(src) };
    saveCells(copy, true);
  };

  const moveCell = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= parsed.cells.length) return;
    const copy = parsed.cells.slice();
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    saveCells(copy);
  };

  const deleteCell = (idx: number) => {
    saveCells(parsed.cells.filter((_, i) => i !== idx));
    if (editingIdx === idx) setEditingIdx(null);
  };

  const clearOutputs = () => {
    saveCells(parsed.cells.map((c) => (c.cell_type === 'code' ? { ...c, execution_count: null, outputs: [] } : c)));
  };

  const kernel = parsed.raw.metadata?.kernelspec?.display_name ?? parsed.raw.metadata?.kernelspec?.language ?? 'Notebook';

  return (
    <div className="studio" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="studio__toolbar">
        <span className="studio__badge">{kernel}</span>
        <span className="studio__meta">{`${parsed.cells.length} cells`}</span>
        {!readOnly && (
          <>
            <button type="button" className="studio__btn" onClick={() => addCell('code')}>
              + Code Cell
            </button>
            <button type="button" className="studio__btn" onClick={() => addCell('markdown')}>
              + Markdown Cell
            </button>
            <button type="button" className="studio__btn" onClick={clearOutputs}>
              Clear Outputs
            </button>
          </>
        )}
      </div>
      <div className="studio__scroll">
        <div className="nb-list">
          {parsed.cells.map((cell, idx) => {
            const src = joinLines(cell.source);
            const isEditing = editingIdx === idx;
            return (
              <div key={cell.id ?? idx} className={`nb-cell nb-cell--${cell.cell_type}`}>
                <div className="nb-cell__bar">
                  <span className="nb-cell__badge">
                    {cell.cell_type === 'code' ? `In [${cell.execution_count ?? ' '}]` : cell.cell_type.toUpperCase()}
                  </span>
                  <span className="studio__spacer" />
                  {!readOnly && (
                    <>
                      <button type="button" className="studio__btn" onClick={() => setEditingIdx(isEditing ? null : idx)}>
                        {isEditing ? 'Done' : 'Edit'}
                      </button>
                      <button type="button" className="studio__btn" disabled={idx === 0} onClick={() => moveCell(idx, -1)}>
                        ↑
                      </button>
                      <button type="button" className="studio__btn" disabled={idx === parsed.cells.length - 1} onClick={() => moveCell(idx, 1)}>
                        ↓
                      </button>
                      <button type="button" className="studio__btn studio__btn--danger" onClick={() => deleteCell(idx)}>
                        ×
                      </button>
                    </>
                  )}
                </div>
                {isEditing ? (
                  <textarea
                    className="nb-cell__editor"
                    rows={Math.max(3, src.split('\n').length + 1)}
                    value={src}
                    onChange={(e) => updateCellSource(idx, e.target.value)}
                  />
                ) : (
                  <pre
                    className={`nb-cell__source${cell.cell_type === 'markdown' ? ' is-prose' : ''}`}
                    onDoubleClick={() => !readOnly && setEditingIdx(idx)}
                  >
                    {src || ' '}
                  </pre>
                )}
                {Array.isArray(cell.outputs) && cell.outputs.length > 0 && (
                  <div className="nb-cell__outputs">
                    {cell.outputs.map((out, oi) => (
                      <NotebookOutput key={oi} output={out} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function NotebookOutput({ output }: { output: Record<string, unknown> }) {
  const outType = String(output.output_type ?? '');
  if (outType === 'stream') {
    return <pre className="nb-output nb-output--stream">{joinLines(output.text)}</pre>;
  }
  if (outType === 'error') {
    const ansiRx = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
    const tb = Array.isArray(output.traceback)
      ? output.traceback.map((l) => String(l).replace(ansiRx, '')).join('\n')
      : `${String(output.ename ?? 'Error')}: ${String(output.evalue ?? '')}`;
    return <pre className="nb-output nb-output--error">{tb}</pre>;
  }
  const data = (typeof output.data === 'object' && output.data !== null ? output.data : {}) as Record<string, unknown>;
  const png = typeof data['image/png'] === 'string' ? data['image/png'].replace(/\s+/g, '') : null;
  const jpg = typeof data['image/jpeg'] === 'string' ? data['image/jpeg'].replace(/\s+/g, '') : null;
  const plain = joinLines(data['text/plain']);
  return (
    <div className="nb-output">
      {png && <img className="nb-output__img" src={`data:image/png;base64,${png}`} alt="Notebook output" />}
      {jpg && <img className="nb-output__img" src={`data:image/jpeg;base64,${jpg}`} alt="Notebook output" />}
      {plain && <pre className="nb-output--stream">{plain}</pre>}
    </div>
  );
}

/* ---------------------------------------------------------------- Interactive SVG & Diagram Studios */

function SvgStudio({ path, services }: { path: WsPath; services: ViewServices }) {
  const { text } = useLiveBufferText(path, services);
  const [zoom, setZoom] = useState(1);
  const [bgMode, setBgMode] = useState<'checker' | 'dark' | 'light'>('checker');
  const seqRef = useRef<SvgSequenceHandle>(null);

  const meta = useMemo(() => {
    const vb = /\bviewBox="([^"]+)"/i.exec(text)?.[1] ?? 'auto';
    const paths = (text.match(/<(?:path|rect|circle|ellipse|polygon|polyline|line|text)\b/gi) ?? []).length;
    const dataUri = `data:image/svg+xml;utf8,${encodeURIComponent(text)}`;
    return { vb, paths, dataUri };
  }, [text]);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLElement && /^(BUTTON|SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.key === ' ') {
      e.preventDefault();
      seqRef.current?.togglePlay();
    }
  };

  return (
    <div className="studio" data-testid="media-view" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="studio__toolbar">
        <span className="studio__badge">SVG Vector</span>
        <span className="studio__meta">{`viewBox: ${meta.vb} · ${meta.paths} elements`}</span>
        <button type="button" className="studio__btn" onClick={() => setZoom((z) => Math.max(0.2, Math.round((z / 1.25) * 100) / 100))}>
          −
        </button>
        <span className="studio__meta">{`${Math.round(zoom * 100)}%`}</span>
        <button type="button" className="studio__btn" onClick={() => setZoom((z) => Math.min(8, Math.round(z * 1.25 * 100) / 100))}>
          +
        </button>
        <button type="button" className="studio__btn" onClick={() => setZoom(1)}>
          1:1
        </button>
        <button
          type="button"
          className="studio__btn"
          onClick={() => setBgMode((b) => (b === 'checker' ? 'dark' : b === 'dark' ? 'light' : 'checker'))}
        >
          {`Backdrop: ${bgMode}`}
        </button>
      </div>
      <div
        className={`media-view media-view--image studio__backdrop--${bgMode}`}
        onWheel={(e: WheelEvent) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setZoom((z) => Math.min(8, Math.max(0.2, z * (e.deltaY < 0 ? 1.1 : 0.9))));
          }
        }}
      >
        {text.trim() ? (
          <SvgSequence key={path} controlRef={seqRef} src={meta.dataUri} alt={wsBasename(path)} path={path}
            workspaceId={services.workspaceId} files={services.files} zoom={zoom} />
        ) : (
          <span className="studio__meta">Empty SVG document</span>
        )}
      </div>
    </div>
  );
}

function DiagramStudio({ path, ext, services }: { path: WsPath; ext: string; services: ViewServices }) {
  const { text } = useLiveBufferText(path, services);
  const [zoom, setZoom] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);

  const parsed = useMemo(() => (ext === 'excalidraw' ? parseExcalidraw(text) : parseMermaid(text)), [ext, text]);

  const convertToBoard = async () => {
    if (!parsed) return;
    const stem = wsBasename(path).replace(/\.[^.]+$/, '');
    const wanted = wsJoin(wsDirname(path), `${stem}.canvas`);
    const target = services.files.stat(wanted) ? wsDuplicateName(wanted, (c) => services.files.stat(c) !== undefined) : wanted;
    const serialized = serializeCanvas(parsed.canvas, DEFAULT_CANVAS_FORMAT);
    const ok = await services.createNote(target, serialized);
    if (ok) services.open(target);
    else setNotice(`Could not create ${target}`);
  };

  if (!parsed) {
    return (
      <div className="media-view--message">
        <strong>Could not parse diagram</strong>
        <span>Switch to Code view to inspect the raw source.</span>
      </div>
    );
  }

  const { bounds, shapes, subType } = parsed.diagram;

  return (
    <div className="studio" tabIndex={-1}>
      <div className="studio__toolbar">
        <span className="studio__badge">{ext === 'excalidraw' ? 'Excalidraw' : 'Mermaid'}</span>
        <span className="studio__meta">{subType}</span>
        <button type="button" className="studio__btn" onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))}>
          −
        </button>
        <span className="studio__meta">{`${Math.round(zoom * 100)}%`}</span>
        <button type="button" className="studio__btn" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>
          +
        </button>
        <button type="button" className="studio__btn" onClick={() => setZoom(1)}>
          Fit
        </button>
        <span className="studio__spacer" />
        <button type="button" className="studio__btn studio__btn--accent" onClick={() => void convertToBoard()}>
          Convert to .canvas Board
        </button>
      </div>
      {notice && <div className="studio__banner">{notice}</div>}
      <div className="studio__canvas-wrap">
        <svg
          className="studio__diagram-svg"
          viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
          style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
        >
          <defs>
            <marker id="diag-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" className="studio__diagram-arrow" />
            </marker>
          </defs>
          {shapes.map((s) => {
            if (s.kind === 'rect') {
              return (
                <g key={s.id} className="studio__diagram-node">
                  <rect x={s.x} y={s.y} width={s.width} height={s.height} rx="8" strokeDasharray={s.dashed ? '6 4' : undefined} />
                  {s.label && (
                    <text x={s.x + s.width / 2} y={s.y + s.height / 2 + 4} textAnchor="middle">
                      {s.label}
                    </text>
                  )}
                </g>
              );
            }
            if (s.kind === 'ellipse') {
              return (
                <g key={s.id} className="studio__diagram-node">
                  <ellipse cx={s.x + s.width / 2} cy={s.y + s.height / 2} rx={s.width / 2} ry={s.height / 2} />
                  {s.label && (
                    <text x={s.x + s.width / 2} y={s.y + s.height / 2 + 4} textAnchor="middle">
                      {s.label}
                    </text>
                  )}
                </g>
              );
            }
            if (s.kind === 'diamond') {
              const cx = s.x + s.width / 2;
              const cy = s.y + s.height / 2;
              const pts = `${cx},${s.y} ${s.x + s.width},${cy} ${cx},${s.y + s.height} ${s.x},${cy}`;
              return (
                <g key={s.id} className="studio__diagram-node">
                  <polygon points={pts} />
                  {s.label && (
                    <text x={cx} y={cy + 4} textAnchor="middle">
                      {s.label}
                    </text>
                  )}
                </g>
              );
            }
            if (s.kind === 'text') {
              return (
                <text key={s.id} x={s.x} y={s.y + 16} className="studio__diagram-text">
                  {s.label}
                </text>
              );
            }
            const pts = s.points ?? [];
            if (pts.length < 2) return null;
            const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${s.x + p.x} ${s.y + p.y}`).join(' ');
            const mid = pts[Math.floor(pts.length / 2)]!;
            return (
              <g key={s.id} className="studio__diagram-edge">
                <path d={d} strokeDasharray={s.dashed ? '6 4' : undefined} markerEnd={s.kind === 'arrow' ? 'url(#diag-arrow)' : undefined} />
                {s.label && (
                  <text x={s.x + mid.x / 2} y={s.y + mid.y / 2 - 6} textAnchor="middle">
                    {s.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Calendar, Contacts, Email */

function CalendarStudio({ path, services }: { path: WsPath; services: ViewServices }) {
  const { text } = useLiveBufferText(path, services);
  const events = useMemo(() => parseIcs(text), [text]);
  return (
    <div className="studio" tabIndex={-1}>
      <div className="studio__toolbar">
        <span className="studio__badge">iCalendar</span>
        <span className="studio__meta">{`${events.length} events`}</span>
      </div>
      <div className="studio__scroll">
        <div className="studio__cards">
          {events.map((ev, i) => (
            <div key={i} className="studio__card">
              <h3>{ev.summary}</h3>
              <div className="studio__meta">{`${ev.start}${ev.end ? ` → ${ev.end}` : ''}`}</div>
              {ev.location && <div className="studio__meta">{`Location: ${ev.location}`}</div>}
              {ev.description && <p>{ev.description}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ContactsStudio({ path, services }: { path: WsPath; services: ViewServices }) {
  const { text } = useLiveBufferText(path, services);
  const contacts = useMemo(() => parseVcf(text), [text]);
  return (
    <div className="studio" tabIndex={-1}>
      <div className="studio__toolbar">
        <span className="studio__badge">vCard Contacts</span>
        <span className="studio__meta">{`${contacts.length} contacts`}</span>
      </div>
      <div className="studio__scroll">
        <div className="studio__cards">
          {contacts.map((c, i) => (
            <div key={i} className="studio__card">
              <h3>{c.fullName}</h3>
              {(c.title || c.org) && <div className="studio__meta">{[c.title, c.org].filter(Boolean).join(' · ')}</div>}
              {c.emails.map((em) => (
                <div key={em}>
                  <code>{em}</code>
                </div>
              ))}
              {c.phones.map((ph) => (
                <div key={ph}>
                  <code>{ph}</code>
                </div>
              ))}
              {c.note && <p>{c.note}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function EmailStudio({ path, services }: { path: WsPath; services: ViewServices }) {
  const { text } = useLiveBufferText(path, services);
  const mail = useMemo(() => parseEml(text), [text]);
  return (
    <div className="studio" tabIndex={-1}>
      <div className="studio__toolbar">
        <span className="studio__badge">Email Message</span>
        <span className="studio__meta">{mail.date}</span>
      </div>
      <div className="studio__scroll">
        <div className="studio__card">
          <h2>{mail.subject}</h2>
          {mail.from && <div className="studio__meta">{`From: ${mail.from}`}</div>}
          {mail.to && <div className="studio__meta">{`To: ${mail.to}`}</div>}
          <pre className="nb-cell__source is-prose">{mail.body}</pre>
        </div>
      </div>
    </div>
  );
}
