import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { mediaUrl } from '../../contracts/media-protocol';
import type { WsPath } from '../../contracts/paths';
import type { ViewServices } from '../../contracts/view-renderers';
import type { ArchiveSummary, OfficeSummary, SqliteTableSummary } from '../../contracts/write-path';
import { behavior } from '../../shared/config';
import {
  extractStrings,
  identifyBinary,
  inspectOffset,
  parseMesh3D,
  parseWasmModule,
  serializeDelimited,
  type Mesh3D,
} from '../../shared/binary-formats';
import { extensionOf } from '../../shared/mime';
import { wsBasename, wsDirname, wsDuplicateName, wsJoin } from '../../shared/workspace-path';
import { api } from '../ipc';
import { lengthToken } from '../tokens';
import { ReadingBar } from './ReadingBar';
import { readingPlaces } from './reading-places';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function readUpTo(path: WsPath, maxTotalBytes: number): Promise<{ bytes: Uint8Array; totalSize: number } | null> {
  const chunk = behavior('binaryChunkBytes');
  const first = await api.invoke('fs:readBytes', path, 0, Math.min(maxTotalBytes, 524288));
  if (!first.ok) return null;
  const target = Math.min(first.totalSize, maxTotalBytes);
  if (first.bytes.length >= target) return { bytes: first.bytes, totalSize: first.totalSize };

  const full = new Uint8Array(target);
  full.set(first.bytes, 0);
  let pos = first.bytes.length;
  while (pos < target) {
    const next = await api.invoke('fs:readBytes', path, pos, Math.min(chunk * 4, target - pos));
    if (!next.ok || next.bytes.length === 0) break;
    full.set(next.bytes, pos);
    pos += next.bytes.length;
  }
  return { bytes: full.subarray(0, pos), totalSize: first.totalSize };
}

/* ============================================================================
 * 1. Universal Hex, Strings & WebAssembly Inspector
 * ========================================================================= */

export function HexBinaryStudio({ path, onReady }: { path: WsPath; onReady?(): void }) {
  const chunkBytes = behavior('binaryChunkBytes');
  const [totalSize, setTotalSize] = useState(0);
  const [chunks, setChunks] = useState<Map<number, Uint8Array>>(() => new Map());
  const [error, setError] = useState<string | null>(null);
  const isWasm = (extensionOf(path) ?? '') === 'wasm';
  const [tab, setTab] = useState<'wasm' | 'hex' | 'strings'>(isWasm ? 'wasm' : 'hex');
  const [selectedOffset, setSelectedOffset] = useState(0);
  const [stringFilter, setStringFilter] = useState('');
  const loadingChunks = useRef(new Set<number>());

  useEffect(() => {
    onReady?.();
  }, [onReady]);

  useEffect(() => {
    let live = true;
    setChunks(new Map());
    setError(null);
    setTab((extensionOf(path) ?? '') === 'wasm' ? 'wasm' : 'hex');
    loadingChunks.current.clear();
    void api.invoke('fs:readBytes', path, 0, chunkBytes).then((res) => {
      if (!live) return;
      if (!res.ok) {
        setError(res.message ?? res.reason);
        return;
      }
      setTotalSize(res.totalSize);
      setChunks(new Map([[0, res.bytes]]));
    });
    return () => {
      live = false;
    };
  }, [path, chunkBytes]);

  const ensureChunk = useCallback(
    (chunkIndex: number) => {
      if (chunks.has(chunkIndex) || loadingChunks.current.has(chunkIndex)) return;
      loadingChunks.current.add(chunkIndex);
      void api.invoke('fs:readBytes', path, chunkIndex * chunkBytes, chunkBytes).then((res) => {
        loadingChunks.current.delete(chunkIndex);
        if (res.ok) {
          setChunks((prev) => {
            const next = new Map(prev);
            next.set(chunkIndex, res.bytes);
            return next;
          });
        }
      });
    },
    [chunks, path, chunkBytes],
  );

  const headBytes = chunks.get(0) ?? new Uint8Array(0);
  const sig = useMemo(() => identifyBinary(headBytes, totalSize), [headBytes, totalSize]);
  const wasm = useMemo(() => (isWasm || sig.category === 'wasm' ? parseWasmModule(headBytes) : null), [isWasm, sig.category, headBytes]);
  const extractedStrings = useMemo(() => extractStrings(headBytes, 4, 600), [headBytes]);

  const byteAt = (offset: number): number | undefined => {
    const ci = Math.floor(offset / chunkBytes);
    const local = offset - ci * chunkBytes;
    return chunks.get(ci)?.[local];
  };

  const inspected = useMemo(() => {
    const ci = Math.floor(selectedOffset / chunkBytes);
    const c = chunks.get(ci);
    if (!c) return null;
    const local = selectedOffset - ci * chunkBytes;
    const info = inspectOffset(c, local);
    return info ? { ...info, offset: selectedOffset } : null;
  }, [chunks, selectedOffset, chunkBytes]);

  const rowCount = Math.ceil(totalSize / 16);
  const scroller = useRef<HTMLDivElement>(null);
  const rowHeight = lengthToken('size', 'hex-row');
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 24,
  });

  const virtualRows = virtualizer.getVirtualItems();
  useEffect(() => {
    for (const item of virtualRows) {
      const ci = Math.floor((item.index * 16) / chunkBytes);
      ensureChunk(ci);
    }
  }, [virtualRows, chunkBytes, ensureChunk]);

  if (error) return <div className="media-view--message">{`Could not read binary: ${error}`}</div>;

  const filteredStrings = stringFilter.trim()
    ? extractedStrings.filter((s) => s.text.toLowerCase().includes(stringFilter.trim().toLowerCase()))
    : extractedStrings;

  return (
    <div className="studio" data-testid="binary-view">
      <div className="studio__toolbar">
        <span className="studio__badge">{sig.format}</span>
        <span className="studio__meta">{`${formatBytes(totalSize)} · ${sig.detail} · Entropy ${sig.entropy}/8`}</span>
        <div className="studio__tabs">
          {wasm && (
            <button type="button" className={`studio__tab${tab === 'wasm' ? ' is-active' : ''}`} onClick={() => setTab('wasm')}>
              WASM Module
            </button>
          )}
          <button type="button" className={`studio__tab${tab === 'hex' ? ' is-active' : ''}`} onClick={() => setTab('hex')}>
            Hex Inspector
          </button>
          <button type="button" className={`studio__tab${tab === 'strings' ? ' is-active' : ''}`} onClick={() => setTab('strings')}>
            Strings ({extractedStrings.length})
          </button>
        </div>
      </div>

      {tab === 'wasm' && wasm ? (
        <div className="studio__scroll">
          <div className="studio__cards">
            <div className="studio__card">
              <h3>WebAssembly Overview</h3>
              <div className="studio__meta">
                {`Version ${wasm.version} · ${wasm.definedFunctions} defined functions · ${wasm.imports.length} imports · ${wasm.exports.length} exports · ${wasm.globalsCount} globals`}
              </div>
              {wasm.memories.map((m, idx) => (
                <div key={idx} className="studio__meta">
                  {`Linear Memory #${idx}: min ${m.minPages} pages (${formatBytes(m.minPages * 65536)})${m.maxPages !== null ? `, max ${m.maxPages} pages` : ''}${m.shared ? ' [shared]' : ''}`}
                </div>
              ))}
            </div>
            <div className="studio__card">
              <h3>Exports ({wasm.exports.length})</h3>
              {wasm.exports.length === 0 ? (
                <span className="studio__meta">None</span>
              ) : (
                <div className="studio__kv">
                  {wasm.exports.map((ex) => (
                    <div key={`${ex.kind}:${ex.name}`} className="studio__kv-row">
                      <span>{`${ex.kind} ${ex.name}`}</span>
                      <code>{ex.signature ?? `#${ex.index}`}</code>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="studio__card">
              <h3>Imports ({wasm.imports.length})</h3>
              {wasm.imports.length === 0 ? (
                <span className="studio__meta">None (standalone module)</span>
              ) : (
                <div className="studio__kv">
                  {wasm.imports.map((im, idx) => (
                    <div key={idx} className="studio__kv-row">
                      <span>{`${im.module}.${im.field}`}</span>
                      <code>{im.signature ?? im.kind}</code>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="studio__card">
              <h3>Sections ({wasm.sections.length})</h3>
              <div className="studio__kv">
                {wasm.sections.map((sec, idx) => (
                  <div key={idx} className="studio__kv-row">
                    <span>{sec.name}</span>
                    <code>{`@0x${sec.offset.toString(16)} (${formatBytes(sec.size)})`}</code>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : tab === 'strings' ? (
        <div className="studio__scroll">
          <div className="studio__subbar">
            <input
              className="studio__input"
              type="search"
              placeholder="Filter printable strings…"
              value={stringFilter}
              onChange={(e) => setStringFilter(e.target.value)}
            />
          </div>
          <div className="studio__kv">
            {filteredStrings.map((s) => (
              <div
                key={s.offset}
                className="studio__kv-row studio__kv-row--clickable"
                onClick={() => {
                  setSelectedOffset(s.offset);
                  setTab('hex');
                }}
              >
                <code>{`0x${s.offset.toString(16).padStart(8, '0')}`}</code>
                <span>{s.text}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="studio__split">
          <div ref={scroller} className="hex-scroller">
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
              {virtualRows.map((item) => {
                const base = item.index * 16;
                const hexCells: React.ReactNode[] = [];
                let ascii = '';
                for (let c = 0; c < 16; c++) {
                  const off = base + c;
                  if (off >= totalSize) {
                    hexCells.push(
                      <span key={c} className="hex-byte is-empty">
                        {'  '}
                      </span>,
                    );
                    continue;
                  }
                  const b = byteAt(off);
                  const hex = b === undefined ? '..' : b.toString(16).padStart(2, '0').toUpperCase();
                  ascii += b !== undefined && b >= 32 && b <= 126 ? String.fromCharCode(b) : '·';
                  hexCells.push(
                    <span
                      key={c}
                      className={`hex-byte${selectedOffset === off ? ' is-selected' : ''}${b === 0 ? ' is-zero' : ''}`}
                      onClick={() => setSelectedOffset(off)}
                    >
                      {hex}
                    </span>,
                  );
                }
                return (
                  <div key={item.index} className="hex-row" style={{ top: item.start, height: rowHeight }}>
                    <span className="hex-offset">{base.toString(16).padStart(8, '0').toUpperCase()}</span>
                    <span className="hex-bytes">{hexCells}</span>
                    <span className="hex-ascii">{ascii}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <aside className="studio__inspector">
            <div className="studio__section-title">Data Inspector</div>
            {inspected ? (
              <div className="studio__kv">
                <div className="studio__kv-row">
                  <span>Offset</span>
                  <code>{`${inspected.offset} (0x${inspected.offset.toString(16).toUpperCase()})`}</code>
                </div>
                <div className="studio__kv-row">
                  <span>Hex / Bits</span>
                  <code>{`${inspected.hex} · ${inspected.bits}`}</code>
                </div>
                <div className="studio__kv-row">
                  <span>UInt8 / Int8</span>
                  <code>{`${inspected.uint8} / ${inspected.int8}`}</code>
                </div>
                {inspected.uint16LE !== null && (
                  <div className="studio__kv-row">
                    <span>UInt16 LE / BE</span>
                    <code>{`${inspected.uint16LE} / ${inspected.uint16BE}`}</code>
                  </div>
                )}
                {inspected.int16LE !== null && (
                  <div className="studio__kv-row">
                    <span>Int16 LE</span>
                    <code>{inspected.int16LE}</code>
                  </div>
                )}
                {inspected.uint32LE !== null && (
                  <div className="studio__kv-row">
                    <span>UInt32 LE / BE</span>
                    <code>{`${inspected.uint32LE} / ${inspected.uint32BE}`}</code>
                  </div>
                )}
                {inspected.int32LE !== null && (
                  <div className="studio__kv-row">
                    <span>Int32 LE</span>
                    <code>{inspected.int32LE}</code>
                  </div>
                )}
                {inspected.float32LE !== null && (
                  <div className="studio__kv-row">
                    <span>Float32 LE</span>
                    <code>{inspected.float32LE}</code>
                  </div>
                )}
                {inspected.float64LE !== null && (
                  <div className="studio__kv-row">
                    <span>Float64 LE</span>
                    <code>{inspected.float64LE}</code>
                  </div>
                )}
                <div className="studio__kv-row">
                  <span>ASCII</span>
                  <code>{inspected.ascii}</code>
                </div>
              </div>
            ) : (
              <span className="studio__meta">Click any byte to decode values.</span>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 2. Interactive 3D Mesh Viewport (.obj, .stl, .ply)
 * ========================================================================= */

type RenderMode3D = 'lit' | 'litWire' | 'wire' | 'points';

export function Model3DStudio({ path }: { path: WsPath }) {
  const [mesh, setMesh] = useState<Mesh3D | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<RenderMode3D>('litWire');
  const [autoSpin, setAutoSpin] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef({ yaw: 0.65, pitch: 0.42, dist: 2.8, panX: 0, panY: 0 });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setMesh(null);
    setError(null);
    const ext = extensionOf(path) ?? 'obj';
    void readUpTo(path, behavior('textSizeLimitBytes') * 2).then((res) => {
      if (!live) return;
      if (!res) {
        setError('Could not read 3D model');
        return;
      }
      const parsed = parseMesh3D(ext, res.bytes);
      if (!parsed) setError('Could not parse vertices or faces from this model');
      else {
        camRef.current = { yaw: 0.65, pitch: 0.42, dist: 2.8, panX: 0, panY: 0 };
        setMesh(parsed);
      }
    });
    return () => {
      live = false;
    };
  }, [path]);

  // Turntable animation runs only while explicitly enabled (`idleCpu` stays ~0% otherwise).
  useEffect(() => {
    if (!autoSpin || !mesh) return;
    let frame = 0;
    const step = () => {
      camRef.current.yaw += 0.012;
      setTick((t) => t + 1);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [autoSpin, mesh]);

  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs || !mesh) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cvs.clientWidth || 640;
    const h = cvs.clientHeight || 420;
    if (cvs.width !== Math.round(w * dpr) || cvs.height !== Math.round(h * dpr)) {
      cvs.width = Math.round(w * dpr);
      cvs.height = Math.round(h * dpr);
    }
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const styles = getComputedStyle(document.documentElement);
    const bg = styles.getPropertyValue('--color-bg').trim();
    const wireColor = styles.getPropertyValue('--color-accent').trim();
    const borderColor = styles.getPropertyValue('--color-border-strong').trim();
    const fillBase = styles.getPropertyValue('--color-surface-hover').trim();

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const { yaw, pitch, dist, panX, panY } = camRef.current;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const invR = 1 / (mesh.radius || 1);
    const fov = Math.min(w, h) * 0.82;

    const vc = mesh.vertexCount;
    const projX = new Float32Array(vc);
    const projY = new Float32Array(vc);
    const projZ = new Float32Array(vc);

    for (let i = 0; i < vc; i++) {
      const vx = (mesh.vertices[i * 3]! - mesh.center.x) * invR;
      const vy = (mesh.vertices[i * 3 + 1]! - mesh.center.y) * invR;
      const vz = (mesh.vertices[i * 3 + 2]! - mesh.center.z) * invR;

      const x1 = vx * cy - vz * sy;
      const z1 = vx * sy + vz * cy;
      const y2 = vy * cp - z1 * sp;
      const z2 = vy * sp + z1 * cp + dist;

      const safeZ = Math.max(0.15, z2);
      projX[i] = w / 2 + panX + (x1 / safeZ) * fov;
      projY[i] = h / 2 + panY - (y2 / safeZ) * fov;
      projZ[i] = z2;
    }

    if (mode === 'points' || mesh.triangleCount === 0) {
      ctx.fillStyle = wireColor;
      const stride = Math.max(1, Math.floor(vc / 20000));
      for (let i = 0; i < vc; i += stride) {
        if (projZ[i]! <= 0.15) continue;
        ctx.fillRect(projX[i]! - 1.5, projY[i]! - 1.5, 3, 3);
      }
      return;
    }

    const tc = mesh.triangleCount;
    const triStride = Math.max(1, Math.floor(tc / 18000));
    const order: { t: number; z: number; shade: number }[] = [];
    // Light direction in camera space: top-right-front.
    const lx = 0.45;
    const ly = 0.65;
    const lz = -0.61;

    for (let t = 0; t < tc; t += triStride) {
      const a = mesh.triangles[t * 3]!;
      const b = mesh.triangles[t * 3 + 1]!;
      const c = mesh.triangles[t * 3 + 2]!;
      const za = projZ[a]!;
      const zb = projZ[b]!;
      const zc = projZ[c]!;
      if (za <= 0.16 || zb <= 0.16 || zc <= 0.16) continue;

      const nx = mesh.faceNormals[t * 3]!;
      const ny = mesh.faceNormals[t * 3 + 1]!;
      const nz = mesh.faceNormals[t * 3 + 2]!;
      const rnx = nx * cy - nz * sy;
      const rnz1 = nx * sy + nz * cy;
      const rny = ny * cp - rnz1 * sp;
      const rnz = ny * sp + rnz1 * cp;
      const dot = Math.abs(rnx * lx + rny * ly + rnz * lz);
      order.push({ t, z: (za + zb + zc) / 3, shade: Math.min(1, 0.22 + dot * 0.78) });
    }

    order.sort((a, b) => b.z - a.z);

    for (const { t, shade } of order) {
      const a = mesh.triangles[t * 3]!;
      const b = mesh.triangles[t * 3 + 1]!;
      const c = mesh.triangles[t * 3 + 2]!;
      ctx.beginPath();
      ctx.moveTo(projX[a]!, projY[a]!);
      ctx.lineTo(projX[b]!, projY[b]!);
      ctx.lineTo(projX[c]!, projY[c]!);
      ctx.closePath();

      if (mode === 'lit' || mode === 'litWire') {
        ctx.globalAlpha = 1;
        ctx.fillStyle = fillBase;
        ctx.fill();
        ctx.globalAlpha = shade * 0.55;
        ctx.fillStyle = wireColor;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (mode === 'wire' || mode === 'litWire') {
        ctx.strokeStyle = mode === 'wire' ? wireColor : borderColor;
        ctx.lineWidth = mode === 'wire' ? 1 : 0.6;
        ctx.stroke();
      }
    }
  }, [mesh, mode, tick]);

  if (error) return <div className="media-view--message">{error}</div>;

  const dims = mesh
    ? `${(mesh.max.x - mesh.min.x).toFixed(2)} × ${(mesh.max.y - mesh.min.y).toFixed(2)} × ${(mesh.max.z - mesh.min.z).toFixed(2)}`
    : '';

  return (
    <div className="studio">
      <div className="studio__toolbar">
        <span className="studio__badge">{mesh ? mesh.format.toUpperCase() : '3D'}</span>
        {mesh && (
          <span className="studio__meta">
            {`${mesh.vertexCount.toLocaleString()} vertices · ${mesh.triangleCount.toLocaleString()} triangles · Size ${dims}`}
          </span>
        )}
        <div className="studio__tabs">
          {(['litWire', 'lit', 'wire', 'points'] as const).map((m) => (
            <button key={m} type="button" className={`studio__tab${mode === m ? ' is-active' : ''}`} onClick={() => setMode(m)}>
              {m === 'litWire' ? 'Shaded + Wire' : m === 'lit' ? 'Shaded' : m === 'wire' ? 'Wireframe' : 'Point Cloud'}
            </button>
          ))}
        </div>
        <button type="button" className={`studio__btn${autoSpin ? ' studio__btn--accent' : ''}`} onClick={() => setAutoSpin((s) => !s)}>
          {autoSpin ? 'Stop Spin' : 'Turntable'}
        </button>
        <button
          type="button"
          className="studio__btn"
          onClick={() => {
            camRef.current = { yaw: 0.65, pitch: 0.42, dist: 2.8, panX: 0, panY: 0 };
            setTick((t) => t + 1);
          }}
        >
          Reset Orbit
        </button>
      </div>
      <div className="studio__canvas-wrap">
        <canvas
          ref={canvasRef}
          className="studio__3d-canvas"
          onPointerDown={(e) => {
            const startX = e.clientX;
            const startY = e.clientY;
            const initial = { ...camRef.current };
            const panning = e.shiftKey || e.button === 1 || e.button === 2;
            const move = (ev: PointerEvent) => {
              const dx = ev.clientX - startX;
              const dy = ev.clientY - startY;
              if (panning) {
                camRef.current.panX = initial.panX + dx;
                camRef.current.panY = initial.panY + dy;
              } else {
                camRef.current.yaw = initial.yaw + dx * 0.01;
                camRef.current.pitch = Math.max(-1.45, Math.min(1.45, initial.pitch + dy * 0.01));
              }
              setTick((t) => t + 1);
            };
            const up = () => {
              window.removeEventListener('pointermove', move);
              window.removeEventListener('pointerup', up);
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
          }}
          onWheel={(e) => {
            e.preventDefault();
            camRef.current.dist = Math.max(0.6, Math.min(12, camRef.current.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
            setTick((t) => t + 1);
          }}
        />
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. Archive, Office (.docx, .odt, .xlsx, .pptx) & EPUB Studio
 * ========================================================================= */

export function ArchiveOfficeStudio({ path, services }: { path: WsPath; services: ViewServices }) {
  const [data, setData] = useState<{ archive: ArchiveSummary; office: OfficeSummary | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'reader' | 'files'>('reader');
  const [filter, setFilter] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<string | null>(null);
  const [entryPreview, setEntryPreview] = useState<{ kind: 'text' | 'binary'; text?: string; size: number } | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [slideIdx, setSlideIdx] = useState(0);
  const [chapterIdx, setChapterIdx] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // EPUB: reopen at the chapter and scroll you left, and keep bookmarks (reading-places.ts).
  const places = readingPlaces(services.workspaceId);
  const place = useSyncExternalStore(places.subscribe, () => places.get(path));
  const chapterScroll = useRef<HTMLDivElement>(null);
  /** Fraction of the chapter to scroll to once it renders. */
  const pendingScroll = useRef<number | null>(null);
  const [readFrac, setReadFrac] = useState(0);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    setSelectedEntry(null);
    setEntryPreview(null);
    setSheetIdx(0);
    setSlideIdx(0);
    setChapterIdx(0);
    void api.invoke('fs:inspectArchive', path).then((res) => {
      if (!live) return;
      if (!res.ok) setError(res.message ?? res.reason);
      else if (res.office?.type === 'ebook') {
        const chapters = res.office.chapters.length;
        void places.ready().then(() => {
          if (!live) return;
          const saved = places.get(path);
          const chapter = Math.min(saved.chapter ?? 0, Math.max(0, chapters - 1));
          pendingScroll.current = chapter === saved.chapter ? saved.scroll ?? 0 : 0;
          setChapterIdx(chapter);
          setData({ archive: res.archive, office: res.office });
          setTab('reader');
        });
      } else {
        setData({ archive: res.archive, office: res.office });
        setTab(res.office ? 'reader' : 'files');
      }
    });
    return () => {
      live = false;
      places.flush();
    };
  }, [path, places]);

  // Scroll a newly shown chapter to where it was left (0 for a chapter picked from the list).
  useLayoutEffect(() => {
    const el = chapterScroll.current;
    const frac = pendingScroll.current;
    if (!el || frac === null) return;
    pendingScroll.current = null;
    el.scrollTop = frac * Math.max(0, el.scrollHeight - el.clientHeight);
    setReadFrac(frac);
  });

  const goToChapter = (chapter: number, scroll = 0) => {
    pendingScroll.current = scroll;
    setChapterIdx(chapter);
    places.setSpot(path, { chapter, scroll });
  };

  useEffect(() => {
    if (!selectedEntry) {
      setEntryPreview(null);
      return;
    }
    let live = true;
    void api.invoke('fs:readArchiveEntry', path, selectedEntry).then((res) => {
      if (!live) return;
      if (res.ok) setEntryPreview({ kind: res.kind, text: res.text, size: res.bytes.byteLength });
      else setEntryPreview({ kind: 'text', text: `[${res.message ?? res.reason}]`, size: 0 });
    });
    return () => {
      live = false;
    };
  }, [path, selectedEntry]);

  if (error) return <div className="media-view--message">{`Could not inspect container: ${error}`}</div>;
  if (!data) return <div className="media-view--message">Inspecting container…</div>;

  const { archive, office } = data;
  const stem = wsBasename(path).replace(/\.[^.]+$/, '');

  const saveBeside = async (ext: string, content: string) => {
    const wanted = wsJoin(wsDirname(path), `${stem}.${ext}`);
    const target = services.files.stat(wanted) ? wsDuplicateName(wanted, (c) => services.files.stat(c) !== undefined) : wanted;
    const ok = await services.createNote(target, content);
    if (ok) services.open(target);
    else setNotice(`Could not create ${target}`);
  };

  const extractSelectedText = async () => {
    if (!selectedEntry || entryPreview?.kind !== 'text' || entryPreview.text === undefined) return;
    const base = selectedEntry.slice(selectedEntry.lastIndexOf('/') + 1) || 'extracted.txt';
    const wanted = wsJoin(wsDirname(path), base);
    const target = services.files.stat(wanted) ? wsDuplicateName(wanted, (c) => services.files.stat(c) !== undefined) : wanted;
    const ok = await services.createNote(target, entryPreview.text);
    if (ok) services.open(target);
    else setNotice(`Could not extract ${target}`);
  };

  const filteredEntries = filter.trim()
    ? archive.entries.filter((e) => e.path.toLowerCase().includes(filter.trim().toLowerCase()))
    : archive.entries;

  return (
    <div className="studio">
      <div className="studio__toolbar">
        <span className="studio__badge">{office ? office.type.toUpperCase() : archive.format.toUpperCase()}</span>
        <span className="studio__meta">
          {`${archive.totalEntries} entries${archive.entries.length < archive.totalEntries ? ` (first ${archive.entries.length.toLocaleString()} listed)` : ''} · ${formatBytes(archive.totalUncompressedBytes)} uncompressed`}
        </span>
        {office && (
          <div className="studio__tabs">
            <button type="button" className={`studio__tab${tab === 'reader' ? ' is-active' : ''}`} onClick={() => setTab('reader')}>
              Formatted View
            </button>
            <button type="button" className={`studio__tab${tab === 'files' ? ' is-active' : ''}`} onClick={() => setTab('files')}>
              Container Files ({archive.totalEntries})
            </button>
          </div>
        )}
        <span className="studio__spacer" />
        {office?.type === 'document' && (
          <button type="button" className="studio__btn studio__btn--accent" onClick={() => void saveBeside('md', office.markdown)}>
            Extract to .md Note
          </button>
        )}
        {office?.type === 'workbook' && office.sheets[sheetIdx] && (
          <button
            type="button"
            className="studio__btn studio__btn--accent"
            onClick={() => void saveBeside('csv', serializeDelimited(office.sheets[sheetIdx]!.rows, ','))}
          >
            Export Sheet to .csv
          </button>
        )}
        {office?.type === 'presentation' && (
          <button
            type="button"
            className="studio__btn studio__btn--accent"
            onClick={() => {
              const md = office.slides
                .map((s) => `## Slide ${s.number}: ${s.title}\n\n${s.bullets.map((b) => `- ${b}`).join('\n')}${s.notes ? `\n\n> Notes: ${s.notes}` : ''}`)
                .join('\n\n');
              void saveBeside('md', `${md}\n`);
            }}
          >
            Export Outline to .md
          </button>
        )}
      </div>
      {office?.type === 'ebook' && tab === 'reader' && (
        <div className="studio__subbar">
          <ReadingBar
            place={place}
            here={office.chapters[chapterIdx] ? `${office.chapters[chapterIdx]!.title} · ${Math.round(readFrac * 100)}%` : null}
            describe={(m) => `Ch. ${(m.chapter ?? 0) + 1} · ${Math.round((m.scroll ?? 0) * 100)}%`}
            onAdd={() => office.chapters[chapterIdx] && places.addBookmark(path, {
              chapter: chapterIdx,
              scroll: readFrac,
              label: `${office.chapters[chapterIdx]!.title}${readFrac > 0.01 ? ` (${Math.round(readFrac * 100)}%)` : ''}`,
            })}
            onJump={(m) => goToChapter(Math.min(m.chapter ?? 0, office.chapters.length - 1), m.scroll ?? 0)}
            onRemove={(m) => places.removeBookmark(path, m.id)}
          />
        </div>
      )}
      {notice && <div className="studio__banner">{notice}</div>}

      {tab === 'reader' && office ? (
        office.type === 'document' ? (
          <div className="studio__scroll">
            <article className="office-doc">
              <h1>{office.title}</h1>
              {office.blocks.map((b, idx) => {
                if (b.kind === 'heading') {
                  return b.level <= 2 ? <h2 key={idx}>{b.text}</h2> : <h3 key={idx}>{b.text}</h3>;
                }
                if (b.kind === 'paragraph') return <p key={idx}>{b.text}</p>;
                if (b.kind === 'list') {
                  return (
                    <ul key={idx}>
                      {b.items.map((it, li) => (
                        <li key={li}>{it}</li>
                      ))}
                    </ul>
                  );
                }
                return (
                  <table key={idx} className="office-table">
                    <tbody>
                      {b.rows.map((r, ri) => (
                        <tr key={ri}>
                          {r.map((c, ci) => (ri === 0 ? <th key={ci}>{c}</th> : <td key={ci}>{c}</td>))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })}
            </article>
          </div>
        ) : office.type === 'workbook' ? (
          <div className="studio__workbook">
            <div className="studio__subbar">
              {office.sheets.map((s, idx) => (
                <button
                  key={s.name}
                  type="button"
                  className={`studio__tab${sheetIdx === idx ? ' is-active' : ''}`}
                  onClick={() => setSheetIdx(idx)}
                >
                  {`${s.name} (${s.rows.length})`}
                </button>
              ))}
            </div>
            <div className="studio__scroll">
              <table className="office-table">
                <tbody>
                  {(office.sheets[sheetIdx]?.rows ?? []).slice(0, 500).map((r, ri) => (
                    <tr key={ri}>
                      {r.map((c, ci) => (ri === 0 ? <th key={ci}>{c}</th> : <td key={ci}>{c}</td>))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : office.type === 'presentation' ? (
          <div className="studio__split">
            <aside className="studio__sidebar">
              {office.slides.map((s, idx) => (
                <button
                  key={s.number}
                  type="button"
                  className={`studio__list-item${slideIdx === idx ? ' is-active' : ''}`}
                  onClick={() => setSlideIdx(idx)}
                >
                  {`${s.number}. ${s.title}`}
                </button>
              ))}
            </aside>
            <div className="studio__scroll">
              {office.slides[slideIdx] && (
                <div className="office-slide">
                  <div className="studio__meta">{`Slide ${office.slides[slideIdx]!.number} of ${office.slides.length}`}</div>
                  <h2>{office.slides[slideIdx]!.title}</h2>
                  <ul>
                    {office.slides[slideIdx]!.bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                  {office.slides[slideIdx]!.notes && (
                    <div className="office-slide__notes">
                      <strong>Speaker Notes</strong>
                      <p>{office.slides[slideIdx]!.notes}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="studio__split">
            <aside className="studio__sidebar">
              <div className="studio__section-title">{office.title}</div>
              {office.creator && <div className="studio__meta">{office.creator}</div>}
              {office.chapters.map((ch, idx) => (
                <button
                  key={ch.id}
                  type="button"
                  className={`studio__list-item${chapterIdx === idx ? ' is-active' : ''}`}
                  onClick={() => goToChapter(idx)}
                >
                  {ch.title}
                </button>
              ))}
            </aside>
            <div
              className="studio__scroll"
              ref={chapterScroll}
              onScroll={(e) => {
                const el = e.currentTarget;
                const room = el.scrollHeight - el.clientHeight;
                const frac = room > 0 ? Math.round((el.scrollTop / room) * 1000) / 1000 : 0;
                setReadFrac(frac);
                places.setSpot(path, { chapter: chapterIdx, scroll: frac });
              }}
            >
              {office.chapters[chapterIdx] && (
                <article className="office-doc">
                  <h2>{office.chapters[chapterIdx]!.title}</h2>
                  {office.chapters[chapterIdx]!.paragraphs.map((p, idx) => (
                    <p key={idx}>{p}</p>
                  ))}
                </article>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="studio__split">
          <aside className="studio__sidebar">
            <input
              className="studio__input"
              type="search"
              placeholder="Search archive entries…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <div className="studio__list">
              {filteredEntries.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  className={`studio__list-item${selectedEntry === entry.path ? ' is-active' : ''}`}
                  disabled={entry.isDir}
                  onClick={() => !entry.isDir && setSelectedEntry(entry.path)}
                >
                  <span>{entry.isDir ? `📁 ${entry.path}/` : entry.path}</span>
                  {!entry.isDir && <span className="studio__meta">{formatBytes(entry.uncompressedSize)}</span>}
                </button>
              ))}
            </div>
          </aside>
          <div className="studio__scroll">
            {selectedEntry && entryPreview ? (
              <div className="studio__card">
                <div className="studio__subbar">
                  <code>{selectedEntry}</code>
                  <span className="studio__meta">{formatBytes(entryPreview.size)}</span>
                  <span className="studio__spacer" />
                  {entryPreview.kind === 'text' && (
                    <button type="button" className="studio__btn studio__btn--accent" onClick={() => void extractSelectedText()}>
                      Extract Entry to Workspace
                    </button>
                  )}
                </div>
                {entryPreview.kind === 'text' ? (
                  <pre className="nb-cell__source">{entryPreview.text}</pre>
                ) : (
                  <div className="studio__meta">{`Binary entry (${formatBytes(entryPreview.size)})`}</div>
                )}
              </div>
            ) : (
              <div className="media-view--message">Select a file from the archive tree to inspect its contents.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 4. SQLite Database Studio (.sqlite, .sqlite3, .db)
 * ========================================================================= */

export function SqliteStudio({ path, services }: { path: WsPath; services: ViewServices }) {
  const [tables, setTables] = useState<SqliteTableSummary[] | null>(null);
  const [sizeBytes, setSizeBytes] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [activeTable, setActiveTable] = useState<string | null>(null);
  const [sql, setSql] = useState('');
  const [result, setResult] = useState<{ columns: string[]; rows: string[][]; durationMs: number; truncated: boolean } | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);

  const runQuery = useCallback(
    async (queryText: string) => {
      setQueryError(null);
      const res = await api.invoke('fs:querySqlite', path, queryText, behavior('sqliteMaxRows'));
      if (res.ok) setResult({ columns: res.columns, rows: res.rows, durationMs: res.durationMs, truncated: res.truncated });
      else setQueryError(res.message ?? res.reason);
    },
    [path],
  );

  useEffect(() => {
    let live = true;
    setTables(null);
    setError(null);
    setResult(null);
    void api.invoke('fs:inspectSqlite', path).then((res) => {
      if (!live) return;
      if (!res.ok) {
        setError(res.message ?? res.reason);
        return;
      }
      setTables(res.tables);
      setSizeBytes(res.sizeBytes);
      const first = res.tables[0];
      if (first) {
        const q = `SELECT * FROM "${first.name.replace(/"/g, '""')}" LIMIT ${behavior('sqliteMaxRows')};`;
        setActiveTable(first.name);
        setSql(q);
        void runQuery(q);
      }
    });
    return () => {
      live = false;
    };
  }, [path, runQuery]);

  const exportCsv = async () => {
    if (!result) return;
    const stem = wsBasename(path).replace(/\.[^.]+$/, '');
    const wanted = wsJoin(wsDirname(path), `${stem}-${activeTable ?? 'query'}.csv`);
    const target = services.files.stat(wanted) ? wsDuplicateName(wanted, (c) => services.files.stat(c) !== undefined) : wanted;
    const csv = serializeDelimited([result.columns, ...result.rows], ',');
    if (await services.createNote(target, csv)) services.open(target);
  };

  if (error) return <div className="media-view--message">{`Could not open SQLite database: ${error}`}</div>;
  if (!tables) return <div className="media-view--message">Inspecting SQLite schema…</div>;

  const selectedMeta = tables.find((t) => t.name === activeTable);

  return (
    <div className="studio">
      <div className="studio__toolbar">
        <span className="studio__badge">SQLite 3</span>
        <span className="studio__meta">{`${tables.length} tables/views · ${formatBytes(sizeBytes)} · Read-only`}</span>
        <span className="studio__spacer" />
        {result && (
          <button type="button" className="studio__btn studio__btn--accent" onClick={() => void exportCsv()}>
            Export Query to .csv
          </button>
        )}
      </div>
      <div className="studio__split">
        <aside className="studio__sidebar">
          <div className="studio__section-title">Tables & Views</div>
          {tables.map((t) => (
            <button
              key={t.name}
              type="button"
              className={`studio__list-item${activeTable === t.name ? ' is-active' : ''}`}
              onClick={() => {
                setActiveTable(t.name);
                const q = `SELECT * FROM "${t.name.replace(/"/g, '""')}" LIMIT ${behavior('sqliteMaxRows')};`;
                setSql(q);
                void runQuery(q);
              }}
            >
              <span>{t.name}</span>
              <span className="studio__meta">{`${t.rowCount.toLocaleString()}${t.rowCountCapped ? '+' : ''}`}</span>
            </button>
          ))}
          {selectedMeta && (
            <div className="studio__kv">
              <div className="studio__section-title">Columns</div>
              {selectedMeta.columns.map((c) => (
                <div key={c.name} className="studio__kv-row">
                  <span>{`${c.pk ? '🔑 ' : ''}${c.name}`}</span>
                  <code>{c.type || 'ANY'}</code>
                </div>
              ))}
            </div>
          )}
        </aside>
        <div className="studio__workbook">
          <div className="studio__query-box">
            <textarea
              className="nb-cell__editor"
              rows={2}
              value={sql}
              placeholder="SELECT * FROM …"
              onChange={(e) => setSql(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void runQuery(sql);
                }
              }}
            />
            <button type="button" className="studio__btn studio__btn--accent" onClick={() => void runQuery(sql)}>
              Run SELECT
            </button>
          </div>
          {queryError && <div className="studio__banner">{queryError}</div>}
          {result && (
            <>
              <div className="studio__subbar">
                <span className="studio__meta">
                  {`${result.rows.length.toLocaleString()} rows in ${result.durationMs} ms${result.truncated ? ' (truncated)' : ''}`}
                </span>
              </div>
              <div className="studio__scroll">
                <table className="office-table">
                  <thead>
                    <tr>
                      {result.columns.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((r, ri) => (
                      <tr key={ri}>
                        {r.map((cell, ci) => (
                          <td key={ci}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 5. Font Specimen Studio (.ttf, .otf, .woff, .woff2)
 * ========================================================================= */

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=[]{};:\'",.<>/?\\|~`§±©®™→←↑↓∞≈≠≤≥';

export function FontStudio({ path, workspaceId, mtimeMs }: { path: WsPath; workspaceId: string; mtimeMs: number }) {
  const [sample, setSample] = useState('The quick brown fox jumps over the lazy dog — 0123456789');
  const [loadedFamily, setLoadedFamily] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const family = `notes-specimen-${Math.random().toString(36).slice(2, 9)}`;
    const url = mediaUrl(workspaceId, path, mtimeMs);
    const face = new FontFace(family, `url("${url}")`);
    face
      .load()
      .then((loaded) => {
        if (!live) return;
        document.fonts.add(loaded);
        setLoadedFamily(family);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
      document.fonts.delete(face);
    };
  }, [path, workspaceId, mtimeMs]);

  if (error) return <div className="media-view--message">{`Could not load font face: ${error}`}</div>;

  const fontStyle = loadedFamily ? { fontFamily: `"${loadedFamily}", sans-serif` } : undefined;

  return (
    <div className="studio">
      <div className="studio__toolbar">
        <span className="studio__badge">{(extensionOf(path) ?? 'FONT').toUpperCase()}</span>
        <span className="studio__meta">{wsBasename(path)}</span>
        <input className="studio__input studio__input--wide" value={sample} onChange={(e) => setSample(e.target.value)} />
      </div>
      <div className="studio__scroll">
        <div className="studio__cards">
          <div className="studio__card">
            {[1, 1.35, 1.85, 2.6].map((mult) => (
              <div key={mult} className="font-waterfall">
                <span className="studio__meta">{`${Math.round(mult * 14)}pt`}</span>
                <div style={{ ...fontStyle, fontSize: `${mult}rem` }}>{sample}</div>
              </div>
            ))}
          </div>
          <div className="studio__card">
            <h3>Glyph Matrix</h3>
            <div className="font-glyph-grid">
              {[...GLYPHS].map((ch) => (
                <div key={ch} className="font-glyph" title={`U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`}>
                  <span className="font-glyph__char" style={fontStyle}>
                    {ch}
                  </span>
                  <code className="font-glyph__code">{`U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`}</code>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
