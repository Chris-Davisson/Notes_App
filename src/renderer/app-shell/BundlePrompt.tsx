import { useEffect, useRef } from 'react';
import type { Bundle } from '../../contracts/context-bundler';
import { api } from '../ipc';

export interface BundlePromptProps {
  /** What was bundled, for the title. */
  label: string;
  /** Null while the bundle is being built. */
  bundle: Bundle | null;
  error: string | null;
  onClose(): void;
}

const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`);

/**
 * Copy Context Bundle (Phase 6 decision 10): what goes in, how big it is, then
 * one click to put it on the clipboard. Nothing is copied before the click.
 */
export function BundlePrompt({ label, bundle, error, onClose }: BundlePromptProps) {
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (bundle) primary.current?.focus();
  }, [bundle]);

  const copy = async () => {
    if (!bundle) return;
    await api.invoke('bundle:copy', bundle.text);
    onClose();
  };

  return (
    <div
      className="move-prompt__backdrop"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="move-prompt bundle-prompt" role="dialog" aria-modal="true" aria-label="Copy Context Bundle" data-testid="bundle-prompt" tabIndex={-1}>
        <div className="move-prompt__title">Copy Context Bundle: {label}</div>
        {error && <div className="bundle-prompt__error">{error}</div>}
        {!bundle && !error && <div className="move-prompt__count">Building…</div>}
        {bundle && (
          <>
            <div className="move-prompt__count" data-testid="bundle-summary">
              {bundle.files.length} {bundle.files.length === 1 ? 'file' : 'files'}
              {bundle.cards ? `, ${bundle.cards} text ${bundle.cards === 1 ? 'card' : 'cards'}` : ''}
              {bundle.relationships ? `, ${bundle.relationships} relationships` : ''} · {kb(bundle.text.length)} · about {bundle.estimatedTokens.toLocaleString()} tokens
            </div>
            <ul className="move-prompt__files bundle-prompt__files">
              {bundle.files.map((f) => (
                <li key={f.path}>
                  <span>{f.path}</span>
                  <span className="move-prompt__count">
                    {f.role === 'neighbour' ? 'linked' : ''}
                    {f.cut ? ' · excerpt' : ''}
                    {f.unsaved ? ' · unsaved' : ''} {kb(f.bytes)}
                  </span>
                </li>
              ))}
            </ul>
            {bundle.leftOut.length > 0 && (
              <details className="move-prompt__group">
                <summary>
                  {bundle.leftOut.length} linked {bundle.leftOut.length === 1 ? 'file' : 'files'} left out (over the size cap)
                </summary>
                <ul className="move-prompt__files">
                  {bundle.leftOut.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        <div className="move-prompt__actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" ref={primary} className="is-primary" data-testid="bundle-copy" disabled={!bundle} onClick={() => void copy()}>
            Copy
          </button>
        </div>
      </div>
    </div>
  );
}
