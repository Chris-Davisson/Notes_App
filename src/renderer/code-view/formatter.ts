import PrettyWorker from './pretty.worker?worker';
import { compactSource, parserFor } from './source';

/** One cancellable request per editor. A slow parse never replaces newer typing. */
export function sourceFormatter(path: string, value: () => string, apply: (text: string, preview: boolean) => void) {
  const parser = parserFor(path);
  let worker: Worker | undefined;
  const cancel = () => {
    worker?.terminate();
    worker = undefined;
  };
  const run = (preview: boolean) => {
    if (!parser) return;
    const text = value();
    if (preview && !compactSource(text, parser)) return;
    cancel();
    try {
      const job = new PrettyWorker();
      worker = job;
      job.onmessage = ({ data }: MessageEvent<string | null>) => {
        if (worker !== job) return;
        cancel();
        if (data !== null && text === value() && (data !== text || !preview)) apply(data, preview);
      };
      job.onerror = () => { if (worker === job) cancel(); };
      job.postMessage({ text, parser });
    } catch {
      cancel();
    }
  };
  return { run, cancel };
}
