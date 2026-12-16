import { useState } from 'react';
import { Icon } from '../styles/Icon';
import type { Bookmark, ReadingPlace } from './reading-places';

/**
 * The bookmark controls a PDF or EPUB reader shows in its toolbar: where you
 * are, Bookmark This Spot, and a list of bookmarks to jump to or remove.
 */
export function ReadingBar({ place, here, describe, onAdd, onJump, onRemove }: {
  place: ReadingPlace;
  /** Where the reader is now ("Page 12"), or null while unknown. */
  here: string | null;
  /** Where a bookmark points ("p. 12", "Ch. 3 · 40%"). */
  describe(mark: Bookmark): string;
  onAdd(): void;
  onJump(mark: Bookmark): void;
  onRemove(mark: Bookmark): void;
}) {
  const [open, setOpen] = useState(false);
  const count = place.bookmarks.length;
  return (
    <div className="reading-bar" data-testid="reading-bar">
      {here && <span className="studio__meta" data-testid="reading-here">{here}</span>}
      <button type="button" className="studio__btn" onClick={onAdd} disabled={!here} title="Bookmark where you are" data-testid="reading-add">
        <Icon name="bookmark" /> Bookmark
      </button>
      <button type="button" className="studio__btn" aria-expanded={open} disabled={!count}
        onClick={() => setOpen((v) => !v)} data-testid="reading-list-toggle">
        {count ? `Bookmarks (${count})` : 'No bookmarks'}
      </button>
      {open && count > 0 && (
        <div className="reading-bar__list" role="list" data-testid="reading-list">
          {place.bookmarks.map((mark) => (
            <div key={mark.id} className="reading-bar__item" role="listitem">
              <button type="button" className="reading-bar__jump" onClick={() => {
                onJump(mark);
                setOpen(false);
              }}>
                <span className="reading-bar__label">{mark.label}</span>
                <span className="reading-bar__where">{describe(mark)}</span>
              </button>
              <button type="button" className="reading-bar__remove" aria-label={`Remove bookmark ${mark.label}`} title="Remove" onClick={() => onRemove(mark)}>
                <Icon name="close" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
