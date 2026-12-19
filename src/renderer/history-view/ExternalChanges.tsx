import { Icon } from '../styles/Icon';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { api } from '../ipc';
import { addChanges, emptyReview, markReviewed, type ExternalChange } from './external-changes';
import { formatTime } from './labels';
import './external-changes.css';

interface Props {
  buffers: BufferStore;
  onReview(path: WsPath): void;
  onOpen(path: WsPath): void;
}

const labels = { create: 'Created', update: 'Edited', delete: 'Deleted' };

function ChangeRow({ item, buffers, onOpen, onReview, onMark }: Props & { item: ExternalChange; onMark(value: boolean): void }) {
  const { path, kind, reviewed } = item;
  const subscribe = useCallback((notify: () => void) => buffers.subscribe(path, notify), [buffers, path]);
  const status = useSyncExternalStore(subscribe, () => {
    const buffer = buffers.get(path);
    if (buffer?.state === 'conflict') return 'Conflict';
    if (buffer?.saveError) return 'Save failed';
    if (buffer?.state === 'dirty' || buffer?.state === 'saving') return 'Unsaved edits';
    return null;
  });
  const folder = wsDirname(path);
  return (
    <li className="external-changes__item" data-testid="external-change" data-path={path} data-kind={kind}>
      <div className="external-changes__file" title={path}>
        <strong>{wsBasename(path)}</strong>
        {folder && <span>{folder}</span>}
      </div>
      <div className="external-changes__state">
        <span>{labels[kind]}</span>
        {status && <strong>{status}</strong>}
      </div>
      <div className="external-changes__actions">
        {kind !== 'delete' && <button type="button" data-testid="external-change-open" aria-label={`Open ${path}`} onClick={() => onOpen(path)}>Open</button>}
        <button type="button" data-testid="external-change-history" aria-label={`Review history of ${path}`} onClick={() => {
          onMark(true);
          onReview(path);
        }}>History</button>
        <button type="button" className="external-changes__mark" data-testid="external-change-reviewed" aria-pressed={reviewed}
          aria-label={`Reviewed ${path}`} title={reviewed ? 'Mark as unreviewed' : 'Mark as reviewed'} onClick={() => onMark(!reviewed)}>
          <svg aria-hidden="true" width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            {reviewed && <path d="m8 12 3 3 5-6" />}
          </svg>
        </button>
      </div>
    </li>
  );
}

/** A workspace-local review list. Opening History is the only way to compare or restore a file. */
export function ExternalChanges({ buffers, onReview, onOpen, limit = behavior('externalReviewLimit') }: Props & { limit?: number }) {
  const [review, setReview] = useState(emptyReview);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => setReview(state => {
    let remaining = limit;
    const batches = state.batches.flatMap(batch => {
      const items = batch.items.slice(0, Math.max(0, remaining));
      remaining -= batch.items.length;
      return items.length ? [{ ...batch, items }] : [];
    });
    return remaining < 0 ? { batches, truncated: true } : state;
  }), [limit]);
  const groupMs = behavior('externalReviewGroupMs');
  useEffect(() => api.on('watcher:externalChanges', (changes) => {
    const now = Date.now();
    setReview((state) => addChanges(state, changes, now, groupMs, limit));
  }), [groupMs, limit]);
  const unread = review.batches.reduce((count, batch) => count + batch.items.filter((item) => !item.reviewed).length, 0);
  const close = () => dialog.current?.close();
  return (
    <>
      <button type="button" className="workspace-row external-changes__trigger" data-testid="external-changes" aria-haspopup="dialog"
        aria-expanded={open} aria-label={`External changes, ${unread} unreviewed`} onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}>
        <Icon name="activity" />
        <span><span className="workspace-long">External changes</span><span className="workspace-short">Changes</span></span>
        <span className="workspace-count external-changes__count" data-empty={!unread}>{unread}</span>
        <Icon name="down" />
      </button>
      <dialog className="external-changes" aria-labelledby="external-changes-heading" aria-modal={open || undefined} ref={dialog}
        data-testid="external-changes-dialog" onClose={(event) => { if (!event.currentTarget.open) setOpen(false); }}>
        <header>
          <h2 id="external-changes-heading">External changes</h2>
          <span role="status">{unread} unreviewed</span>
          <button type="button" data-testid="external-changes-close" onClick={close}>Close</button>
        </header>
        <div className="external-changes__body">
          {!review.batches.length && <p>Changes made by other apps will appear here while this workspace is open.</p>}
          {open && review.batches.map((batch) => (
            <section key={batch.started}>
              <h3><time dateTime={new Date(batch.time).toISOString()}>{formatTime(batch.time)}</time>
                <span>{batch.items.length} {batch.items.length === 1 ? 'file' : 'files'}</span></h3>
              <ul>
                {batch.items.map((item) => (
                  <ChangeRow key={item.path} item={item} buffers={buffers}
                    onMark={(value) => setReview((state) => markReviewed(state, item, value))}
                    onReview={(path) => { close(); onReview(path); }}
                    onOpen={(path) => { close(); onOpen(path); }}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
        <footer>
          {review.truncated && <p>Showing the {limit} most recent paths. Older changes have dropped off this list.</p>}
          <p>Use History to compare saved versions. Marking an item reviewed leaves files and conflicts unchanged.</p>
        </footer>
      </dialog>
    </>
  );
}
