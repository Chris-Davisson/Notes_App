import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { mediaUrl } from '../../contracts/media-protocol';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { behavior } from '../../shared/config';
import { cycleEmbed, svgFrames } from './svg-frames';

export interface SvgSequenceHandle {
  togglePlay(): void;
}

interface Props {
  path: WsPath;
  workspaceId: string;
  files: WhiteboardFiles;
  src: string;
  alt: string;
  /** Article embeds opt into playback. Preview initially shows just the selected file. */
  interval?: number;
  zoom?: number;
  controlRef?: Ref<SvgSequenceHandle>;
}

const PREVIEW_DURATIONS = [100, 200, 250, 700, 1000, 2000];

function PlayPauseGlyph({ playing }: { playing: boolean }) {
  return playing ? (
    <svg className="svg-sequence__icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="3.5" y="2.5" width="3" height="11" rx="0.8" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="0.8" />
    </svg>
  ) : (
    <svg className="svg-sequence__icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M4.5 3.1a.8.8 0 0 1 1.22-.68l7.3 4.4a.8.8 0 0 1 0 1.36l-7.3 4.4A.8.8 0 0 1 4.5 11.9V3.1Z" />
    </svg>
  );
}

/** Each frame stays in an img. No untrusted SVG markup is mounted in the app DOM. */
export function SvgSequence({ path, workspaceId, files, src, alt, interval, zoom, controlRef }: Props) {
  const [frames, setFrames] = useState(() => svgFrames(path, files.files));
  const [step, setStep] = useState(0);
  const [ms, setMs] = useState(interval ?? behavior('svgFrameMs'));
  const [playing, setPlaying] = useState(() => !!interval && typeof window !== 'undefined' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [visible, setVisible] = useState(false);
  const [copy, setCopy] = useState('Copy article embed');
  const img = useRef<HTMLImageElement>(null);
  const preloaded = useRef<HTMLImageElement[]>([]);
  const multi = frames.length > 1;

  useEffect(() => {
    const refresh = () => setFrames(svgFrames(path, files.files));
    const off = files.subscribe(refresh);
    refresh();
    return off;
  }, [path, files]);

  // Keep decoded sibling frames warm so cycling never flashes between frames.
  const sources = useMemo(
    () => frames.map((frame) => (frame === path ? src : mediaUrl(workspaceId, frame, files.stat(frame)?.mtimeMs))),
    [frames, path, src, workspaceId, files],
  );
  useEffect(() => {
    if (!multi || typeof Image === 'undefined') {
      preloaded.current = [];
      return;
    }
    preloaded.current = sources.map((url) => {
      const el = new Image();
      el.decoding = 'async';
      el.src = url;
      void el.decode?.().catch(() => {});
      return el;
    });
    return () => { preloaded.current = []; };
  }, [multi, sources]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => { if (mq.matches) setPlaying(false); };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!multi || !img.current) return;
    let inView = false;
    const update = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver((entries) => {
      const latest = entries.at(-1);
      inView = !!latest?.isIntersecting;
      update();
    });
    observer.observe(img.current);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [multi]);

  useEffect(() => {
    if (!playing || !visible || !multi) return;
    const timer = window.setInterval(() => setStep(n => (n + 1) % frames.length), ms);
    return () => window.clearInterval(timer);
  }, [playing, visible, multi, frames.length, ms]);

  const togglePlay = useCallback(() => {
    if (multi) setPlaying((p) => !p);
  }, [multi]);

  useImperativeHandle(controlRef, () => ({ togglePlay }), [togglePlay]);

  const index = step % frames.length;
  const source = sources[index] ?? src;
  const image = <img ref={img} alt={alt} src={source} draggable={false} loading={interval && !multi ? 'lazy' : undefined}
    style={zoom ? { transform: `scale(${zoom})` } : undefined} />;
  if (!multi) return image;

  const toggle = (
    <button
      type="button"
      className="svg-sequence__toggle"
      aria-label={playing ? 'Pause animation' : 'Play animation'}
      title={playing ? 'Pause' : 'Play'}
      aria-pressed={playing}
      onClick={togglePlay}
    >
      <PlayPauseGlyph playing={playing} />
    </button>
  );

  if (interval) {
    return (
      <span className="svg-sequence" role="group" aria-label="SVG animation">
        {image}
        {toggle}
      </span>
    );
  }

  const durations = [...new Set([...PREVIEW_DURATIONS, behavior('svgFrameMs')])].sort((a, b) => a - b);
  return (
    <>
      {image}
      <span className="svg-sequence__controls" role="group" aria-label="SVG animation">
        <select aria-label="Frame duration" value={ms} onChange={e => {
          setMs(Number(e.target.value));
          setCopy('Copy article embed');
        }}>
          {durations.map(n => <option key={n} value={n}>{n} ms</option>)}
        </select>
        <button type="button" className="svg-sequence__copy" onClick={async () => {
          try {
            await navigator.clipboard.writeText(cycleEmbed(path, ms));
            setCopy('Copied');
          } catch { setCopy('Copy failed'); }
        }}>{copy}</button>
        {toggle}
      </span>
    </>
  );
}
