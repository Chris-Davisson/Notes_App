import { lazy, Suspense, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { mediaUrl } from '../../contracts/media-protocol';
import type { WsPath } from '../../contracts/paths';
import type { ViewRendererProps } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';
import { extensionOf } from '../../shared/mime';
import { wsBasename } from '../../shared/workspace-path';
import { behavior } from '../../shared/config';
import { api } from '../ipc';
import { ThemeContext } from '../theme-engine/context';
import { ReadingBar } from './ReadingBar';
import { readingPlaces } from './reading-places';

const SpreadsheetView = lazy(() => import('./SpreadsheetView').then((m) => ({ default: m.SpreadsheetView })));
const StructuredDataView = lazy(() => import('./StructuredDataView').then((m) => ({ default: m.StructuredDataView })));
const Model3DStudio = lazy(() => import('./BinaryStudios').then((m) => ({ default: m.Model3DStudio })));
const ArchiveOfficeStudio = lazy(() => import('./BinaryStudios').then((m) => ({ default: m.ArchiveOfficeStudio })));
const SqliteStudio = lazy(() => import('./BinaryStudios').then((m) => ({ default: m.SqliteStudio })));
const FontStudio = lazy(() => import('./BinaryStudios').then((m) => ({ default: m.FontStudio })));
const HexBinaryStudio = lazy(() => import('./BinaryStudios').then((m) => ({ default: m.HexBinaryStudio })));

/**
 * Universal Data & Media View (VISION Clarification 3):
 * - Tabular (.csv, .tsv, .psv, .jsonl, .ndjson) → Interactive Spreadsheet Studio
 * - Structured / Notebooks / Vector / Diagrams (.json, .geojson, .ipynb, .svg, .excalidraw, .mermaid, .ics, .vcf, .eml)
 * - Images → Zoom/Pan/Pixel-Grid Image Studio (+ Hex tab)
 * - Audio → Waveform + Speed/Loop Studio
 * - Video → Speed/Loop/Frame-Step Studio
 * - PDF → Chromium viewer in `canvas-file://` frame
 * - 3D Models (.obj, .stl, .ply) → Interactive 3D Orbit Viewport
 * - Archives & Office / EPUB (.zip, .tar, .tgz, .docx, .odt, .xlsx, .pptx, .epub)
 * - SQLite Databases (.sqlite, .sqlite3, .db) → Schema + Read-Only SQL Studio
 * - Fonts (.ttf, .otf, .woff, .woff2) → Font Specimen & Glyph Matrix
 * - WASM & Arbitrary Binaries → WebAssembly / Magic-Byte / Hex & Strings Inspector
 */
export function MediaView({ path, services, viewKey, onReady, autoFocus, userOpened }: Pick<ViewRendererProps, 'path' | 'services' | 'viewKey' | 'onReady' | 'autoFocus' | 'userOpened'>) {
  const engine = useContext(ThemeContext);
  // Snapshot the preference on open. Restoring a workspace must stay quiet.
  const [play] = useState(() => (userOpened ?? autoFocus) && engine?.settings());
  const stat = useSyncExternalStore(services.files.subscribe, () => services.files.stat(path));
  const kind = fileKindOf(path);
  const ext = (extensionOf(path) ?? '').toLowerCase();
  useEffect(() => onReady(), [onReady]);

  if (kind === 'csv') {
    return (
      <Suspense fallback={null}>
        <SpreadsheetView path={path} buffers={services.buffers} viewKey={viewKey} />
      </Suspense>
    );
  }
  if (kind === 'notebook' || kind === 'diagram' || kind === 'data' || ext === 'svg' || ext === 'json' || ext === 'har' || ext === 'webmanifest') {
    return (
      <Suspense fallback={null}>
        <StructuredDataView path={path} services={services} viewKey={viewKey} />
      </Suspense>
    );
  }
  if (!stat) return <div className="media-view media-view--message">Not found</div>;

  if (kind === 'model3d') {
    return (
      <Suspense fallback={null}>
        <Model3DStudio path={path} />
      </Suspense>
    );
  }
  if (kind === 'archive' || kind === 'office') {
    return (
      <Suspense fallback={null}>
        <ArchiveOfficeStudio path={path} services={services} />
      </Suspense>
    );
  }
  if (kind === 'sqlite') {
    return (
      <Suspense fallback={null}>
        <SqliteStudio path={path} services={services} />
      </Suspense>
    );
  }
  if (kind === 'font') {
    return (
      <Suspense fallback={null}>
        <FontStudio path={path} workspaceId={services.workspaceId} mtimeMs={stat.mtimeMs} />
      </Suspense>
    );
  }
  if (kind === 'wasm' || kind === 'other') {
    return (
      <Suspense fallback={null}>
        <HexBinaryStudio path={path} />
      </Suspense>
    );
  }

  const url = mediaUrl(services.workspaceId, path, stat.mtimeMs);
  switch (kind) {
    case 'image':
      return <ImageStudio path={path} url={url} sizeBytes={stat.size} />;
    case 'video':
      return <VideoStudio autoPlay={!!play && !!play.playVideoOnOpen} path={path} url={url} />;
    case 'audio':
      return <AudioStudio autoPlay={!!play && !!play.playAudioOnOpen} path={path} url={url} />;
    case 'pdf':
      return <PdfReader path={path} url={url} workspaceId={services.workspaceId} />;
    default:
      return (
        <Suspense fallback={null}>
          <HexBinaryStudio path={path} />
        </Suspense>
      );
  }
}

/**
 * A PDF in Chromium's viewer, reopened at the page you were on, with
 * bookmarks. Main reads the viewer's page every `readingPlacePollMs`
 * (`pdf:currentPage`); a jump asks the viewer to go there, or reloads the
 * frame at `#page=N` if the viewer does not answer.
 */
function PdfReader({ path, url, workspaceId }: { path: WsPath; url: string; workspaceId: string }) {
  const store = readingPlaces(workspaceId);
  const place = useSyncExternalStore(store.subscribe, () => store.get(path));
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<number | null>(null);
  /** The page the frame was opened at; a new value reloads the frame there. */
  const [start, setStart] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    setReady(false);
    setPage(null);
    void store.ready().then(() => {
      if (!live) return;
      setStart(store.get(path).page ?? 1);
      setReady(true);
    });
    return () => {
      live = false;
      store.flush();
    };
  }, [store, path]);

  useEffect(() => {
    if (!ready || start === null) return;
    let live = true;
    let polls = 0;
    // The viewer reports page 1 until it has scrolled to `#page`; record nothing until it gets there or the reader moves on.
    let settled = start <= 1;
    const poll = async () => {
      const now = await api.invoke('pdf:currentPage', url);
      if (!live || now === null) return;
      polls += 1;
      if (!settled && (now === start || polls > 2)) settled = true;
      if (!settled) return;
      setPage(now);
      store.setSpot(path, { page: now });
    };
    const timer = setInterval(() => void poll(), behavior('readingPlacePollMs'));
    void poll();
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [ready, start, url, path, store]);

  const jump = async (to: number) => {
    setPage(to);
    store.setSpot(path, { page: to });
    if (!(await api.invoke('pdf:goToPage', url, to))) setStart(to);
  };

  if (!ready || start === null) return <div className="media-view media-view--pdf" data-testid="media-view" />;
  return (
    <div className="media-view media-view--pdf media-view--reader" data-testid="media-view">
      <div className="studio__toolbar">
        <ReadingBar
          place={place}
          here={page === null ? null : `Page ${page}`}
          describe={(m) => `p. ${m.page ?? 1}`}
          onAdd={() => page !== null && store.addBookmark(path, { page, label: `Page ${page}` })}
          onJump={(m) => void jump(m.page ?? 1)}
          onRemove={(m) => store.removeBookmark(path, m.id)}
        />
      </div>
      {/* No `sandbox` attribute: a sandboxed frame cannot host the viewer. The key reloads it at a new start page. */}
      <iframe key={start} src={start > 1 ? `${url}#page=${start}` : url} title={wsBasename(path)} referrerPolicy="no-referrer" data-testid="pdf-frame" />
    </div>
  );
}

function ImageStudio({ path, url, sizeBytes }: { path: WsPath; url: string; sizeBytes: number }) {
  const [zoom, setZoom] = useState(1);
  const [pixelated, setPixelated] = useState(false);
  const [backdrop, setBackdrop] = useState<'theme' | 'checker' | 'light'>('theme');
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [hexMode, setHexMode] = useState(false);

  if (hexMode) {
    return (
      <div className="studio">
        <div className="studio__subbar">
          <button type="button" className="studio__btn studio__btn--accent" onClick={() => setHexMode(false)}>
            ← Back to Image
          </button>
        </div>
        <Suspense fallback={null}>
          <HexBinaryStudio path={path} />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="studio" data-testid="media-view" tabIndex={-1}>
      <div className="studio__toolbar">
        <span className="studio__badge">{(extensionOf(path) ?? 'IMG').toUpperCase()}</span>
        <span className="studio__meta">
          {`${dims ? `${dims.w} × ${dims.h} · ` : ''}${sizeBytes < 1024 ? `${sizeBytes} B` : `${(sizeBytes / 1024).toFixed(1)} KB`}`}
        </span>
        <button type="button" className="studio__btn" onClick={() => setZoom((z) => Math.max(0.1, Math.round((z / 1.25) * 100) / 100))}>
          −
        </button>
        <span className="studio__meta">{`${Math.round(zoom * 100)}%`}</span>
        <button type="button" className="studio__btn" onClick={() => setZoom((z) => Math.min(16, Math.round(z * 1.25 * 100) / 100))}>
          +
        </button>
        <button type="button" className="studio__btn" onClick={() => setZoom(1)}>
          Fit
        </button>
        <button type="button" className={`studio__btn${pixelated ? ' studio__btn--accent' : ''}`} onClick={() => setPixelated((p) => !p)}>
          Pixel Grid
        </button>
        <button
          type="button"
          className="studio__btn"
          onClick={() => setBackdrop((b) => (b === 'theme' ? 'checker' : b === 'checker' ? 'light' : 'theme'))}
        >
          {`Bg: ${backdrop}`}
        </button>
        <span className="studio__spacer" />
        <button type="button" className="studio__btn" onClick={() => setHexMode(true)}>
          Hex
        </button>
      </div>
      <div
        className={`media-view media-view--image${backdrop !== 'theme' ? ` studio__backdrop--${backdrop}` : ''}`}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setZoom((z) => Math.min(16, Math.max(0.1, z * (e.deltaY < 0 ? 1.12 : 0.89))));
          }
        }}
      >
        <img
          src={url}
          alt={wsBasename(path)}
          draggable={false}
          onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={{
            transform: zoom === 1 ? undefined : `scale(${zoom})`,
            transformOrigin: 'center center',
            imageRendering: pixelated ? 'pixelated' : undefined,
          }}
        />
      </div>
    </div>
  );
}

function VideoStudio({ path, url, autoPlay }: { path: WsPath; url: string; autoPlay: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [res, setRes] = useState<string>('');

  const stepFrame = (frames: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + frames / 30));
  };

  return (
    <div className="studio" data-testid="media-view" tabIndex={-1}>
      <div className="studio__toolbar">
        <span className="studio__badge">{(extensionOf(path) ?? 'VIDEO').toUpperCase()}</span>
        {res && <span className="studio__meta">{res}</span>}
        <button type="button" className="studio__btn" onClick={() => stepFrame(-1)} title="Previous frame">
          −1f
        </button>
        <button type="button" className="studio__btn" onClick={() => stepFrame(1)} title="Next frame">
          +1f
        </button>
        <button
          type="button"
          className="studio__btn"
          onClick={() => {
            const rates = [0.5, 1, 1.25, 1.5, 2];
            const next = rates[(rates.indexOf(rate) + 1) % rates.length]!;
            setRate(next);
            if (videoRef.current) videoRef.current.playbackRate = next;
          }}
        >
          {`${rate}×`}
        </button>
        <button type="button" className={`studio__btn${loop ? ' studio__btn--accent' : ''}`} onClick={() => setLoop((l) => !l)}>
          Loop
        </button>
      </div>
      <div className="media-view media-view--image">
        <video
          ref={videoRef}
          autoPlay={autoPlay}
          src={url}
          controls
          loop={loop}
          preload="metadata"
          onLoadedMetadata={(e) => setRes(`${e.currentTarget.videoWidth} × ${e.currentTarget.videoHeight}`)}
        />
      </div>
    </div>
  );
}

function AudioStudio({ path, url, autoPlay }: { path: WsPath; url: string; autoPlay: boolean }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const waveRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [progress, setProgress] = useState(0);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);

  // Decode audio peaks once for the interactive waveform scrubber.
  useEffect(() => {
    let live = true;
    setPeaks(null);
    void api
      .invoke('fs:readBytes', path, 0, 524288 * 4)
      .then(async (res) => {
        if (!live || !res.ok || typeof AudioContext === 'undefined') return;
        const ctx = new AudioContext();
        try {
          const copy = res.bytes.slice().buffer;
          const decoded = await ctx.decodeAudioData(copy);
          const ch = decoded.getChannelData(0);
          const bars = 120;
          const block = Math.max(1, Math.floor(ch.length / bars));
          const out = new Float32Array(bars);
          let max = 0.001;
          for (let i = 0; i < bars; i++) {
            let sum = 0;
            const start = i * block;
            for (let j = 0; j < block && start + j < ch.length; j++) sum += Math.abs(ch[start + j]!);
            out[i] = sum / block;
            if (out[i]! > max) max = out[i]!;
          }
          for (let i = 0; i < bars; i++) out[i] = out[i]! / max;
          if (live) setPeaks(out);
        } catch {
          // Unsupported codec or large truncated stream: standard player still works.
        } finally {
          void ctx.close();
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [path]);

  useEffect(() => {
    const cvs = waveRef.current;
    if (!cvs || !peaks) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cvs.clientWidth || 480;
    const h = cvs.clientHeight || 88;
    cvs.width = Math.round(w * dpr);
    cvs.height = Math.round(h * dpr);
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const styles = getComputedStyle(document.documentElement);
    const played = styles.getPropertyValue('--color-accent').trim();
    const unplayed = styles.getPropertyValue('--color-border-strong').trim();

    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const amp = Math.max(0.08, peaks[i]!);
      const bh = amp * (h * 0.84);
      ctx.fillStyle = i / peaks.length <= progress ? played : unplayed;
      ctx.fillRect(i * barW + 1, (h - bh) / 2, Math.max(1, barW - 2), bh);
    }
  }, [peaks, progress]);

  return (
    <div className="studio" data-testid="media-view" tabIndex={-1}>
      <div className="studio__toolbar">
        <span className="studio__badge">{(extensionOf(path) ?? 'AUDIO').toUpperCase()}</span>
        <span className="studio__meta">{wsBasename(path)}</span>
        <button
          type="button"
          className="studio__btn"
          onClick={() => {
            const rates = [0.75, 1, 1.25, 1.5, 2];
            const next = rates[(rates.indexOf(rate) + 1) % rates.length]!;
            setRate(next);
            if (audioRef.current) audioRef.current.playbackRate = next;
          }}
        >
          {`${rate}×`}
        </button>
        <button type="button" className={`studio__btn${loop ? ' studio__btn--accent' : ''}`} onClick={() => setLoop((l) => !l)}>
          Loop
        </button>
      </div>
      <div className="media-view media-view--message">
        {peaks && (
          <canvas
            ref={waveRef}
            className="studio__waveform"
            onClick={(e) => {
              const a = audioRef.current;
              if (!a || !Number.isFinite(a.duration)) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              a.currentTime = ratio * a.duration;
              setProgress(ratio);
            }}
          />
        )}
        <audio
          ref={audioRef}
          autoPlay={autoPlay}
          src={url}
          controls
          loop={loop}
          preload="metadata"
          onTimeUpdate={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setProgress(e.currentTarget.currentTime / d);
          }}
        />
      </div>
    </div>
  );
}
