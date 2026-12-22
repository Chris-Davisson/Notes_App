import { lazy, Suspense, useEffect, useState } from 'react';
import { behavior } from '../../shared/config';

const Syntax = lazy(() => import('./Syntax'));

export function CodeExample({ language, source }: { language: string; source: string }) {
  const [status, setStatus] = useState('Copy');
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
        <button type="button" onClick={copy} aria-live="polite">{status}</button>
      </div>
      <pre tabIndex={0}><code>{language && source.length <= 32000
        ? <Suspense fallback={source}><Syntax language={language} source={source} /></Suspense>
        : source}</code></pre>
    </>
  );
}
