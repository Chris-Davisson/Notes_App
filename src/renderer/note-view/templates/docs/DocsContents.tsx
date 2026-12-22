import { useMemo, useState } from 'react';
import type { Note, Section } from '../../../../shared/note-html/note';
import { text } from '../../../../shared/note-html/tree';
import { Contents } from '../../content';

export function DocsContents({ note, sections, current, jump, heading }: {
  note: Note; sections: Section[]; current: number; jump(block: number): void; heading?: string | undefined;
}) {
  const [query, setQuery] = useState('');
  const index = useMemo(() => sections.map(({ block, title }, i) => {
    const body = note.blocks.slice(Math.max(0, block), sections[i + 1]?.block).map(b => text(b.node));
    return [title, ...body].join(' ').toLowerCase();
  }), [note, sections]);
  const term = query.trim().toLowerCase();
  const matches = term ? sections.filter((_, i) => index[i]!.includes(term)) : sections;
  return (
    <>
      <input type="search" aria-label="Search sections" placeholder="Search sections" value={query}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && matches.length) jump(matches[0]!.block);
          if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
        }} />
      {matches.length ? <Contents sections={matches} current={current} heading={heading} jump={jump} /> : <p>No matching sections</p>}
    </>
  );
}
