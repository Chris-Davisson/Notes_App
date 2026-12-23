import { createContext, useContext, lazy, Suspense, useEffect, useState } from 'react';
import { behavior } from '../../../../shared/config';

export const WrapExamples = createContext(false);

const Syntax = lazy(() => import('./Syntax'));

export function exampleInfo(meta: string) {
  const match = /\{([\d, -]+)\}(?:\s*:\s*(.*))?$/.exec(meta);
  return { label: meta.slice(0, match?.index).trim(), lines: match?.[1] ?? '', annotation: match?.[2] };
}

export function CodeExample({ language, source, meta }: { language: string; source: string; meta: string }) {
  const [status, setStatus] = useState('Copy');
  const defaultWrap = useContext(WrapExamples);
  const [wrap, setWrap] = useState(defaultWrap);
  useEffect(() => setWrap(defaultWrap), [defaultWrap]);
  const { lines, annotation } = exampleInfo(meta);
  useEffect(() => {
    if (status === 'Copy') return;
    const timer = window.setTimeout(() => setStatus('Copy'), behavior('codeCopyFeedbackMs'));
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(source);
      setStatus('Copied');
    } catch {
      setStatus('Copy failed');
    }
  }

  return (
    <>
      <div className="docs-caption">
        <span>{language || 'Code'}</span>
        <button type="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>Wrap</button>
        <button type="button" onClick={copy} aria-live="polite">{status}</button>
      </div>
      <pre tabIndex={0} data-wrap={wrap}><code>{(language || lines) && source.length <= 32000
        ? <Suspense fallback={source}><Syntax language={language} source={source} lines={lines} /></Suspense>
        : source}</code></pre>
      {annotation && <div className="docs-annotation"><b>Lines {lines}</b> {annotation}</div>}
    </>
  );
}
