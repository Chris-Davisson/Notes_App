import { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '../../contracts/media-protocol';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { behavior } from '../../shared/config';
import { cycleEmbed, svgFrames } from './svg-frames';

interface Props {
  path: WsPath;
  workspaceId: string;
  files: WhiteboardFiles;
  src: string;
  alt: string;
  /** Article embeds opt into playback. Preview initially shows just the selected file. */
  interval?: number;
  zoom?: number;
}

/** Each frame stays in an img. No untrusted SVG markup is mounted in the app DOM. */
export function SvgSequence({ path, workspaceId, files, src, alt, interval, zoom }: Props) {
  const [frames, setFrames] = useState(() => svgFrames(path, files.files));
  const [step, setStep] = useState(0);
  const [ms, setMs] = useState(interval ?? behavior('svgFrameMs'));
  const [playing, setPlaying] = useState(() => !!interval && typeof window !== 'undefined' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [visible, setVisible] = useState(false);
  const [copy, setCopy] = useState('Copy article embed');
  const img = useRef<HTMLImageElement>(null);
  const multi = frames.length > 1;

  useEffect(() => {
    const refresh = () => setFrames(svgFrames(path, files.files));
    const off = files.subscribe(refresh);
    refresh();
    return off;
  }, [path, files]);

  useEffect(() => {
    if (!multi || !img.current) return;
    let inView = false;
    const update = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = !!entry?.isIntersecting;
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

  const index = step % frames.length;
  const frame = frames[index]!;
  const source = frame === path ? src : mediaUrl(workspaceId, frame, files.stat(frame)?.mtimeMs);
  const image = <img ref={img} alt={alt} src={source} draggable={false} loading={interval ? 'lazy' : undefined}
    style={zoom ? { transform: `scale(${zoom})` } : undefined} />;
  if (!multi) return image;

  const controls = (
    <span className="svg-sequence__controls" role="group" aria-label="SVG animation">
      <button type="button" onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
      <button type="button" aria-label="Next frame" title="Next frame" onClick={() => {
        setPlaying(false);
        setStep((index + 1) % frames.length);
      }}>{index + 1} / {frames.length} ›</button>
      {!interval && <>
        <select aria-label="Frame duration" value={ms} onChange={e => {
          setMs(Number(e.target.value));
          setCopy('Copy article embed');
        }}>
          {[...new Set([100, 250, behavior('svgFrameMs'), 1000, 2000])].sort((a, b) => a - b).map(n =>
            <option key={n} value={n}>{n} ms</option>)}
        </select>
        <button type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(cycleEmbed(path, ms));
            setCopy('Copied');
          } catch { setCopy('Copy failed'); }
        }}>{copy}</button>
      </>}
    </span>
  );
  return interval
    ? <span className="svg-sequence">{image}{controls}</span>
    : <>{image}{controls}</>;
}
