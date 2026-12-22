import { type ReactNode, useId, useState } from 'react';
import type { Note } from '../../../../shared/note-html/note';
import { exampleInfo } from './CodeExample';

function Tabs({ labels, panels }: { labels: string[]; panels: ReactNode[] }) {
  const id = useId();
  const [selected, select] = useState(0);
  const active = selected < labels.length ? selected : 0;
  return (
    <div className="docs-tabs">
      <div role="tablist" aria-label="Code examples">
        {labels.map((label, i) => (
          <button key={i} type="button" role="tab" id={id + '-tab-' + i}
            aria-controls={id + '-panel-' + i} aria-selected={i === active} tabIndex={i === active ? 0 : -1}
            onClick={() => select(i)} onKeyDown={event => {
              const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: labels.length - 1 }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              const index = (next + labels.length) % labels.length;
              select(index);
              event.currentTarget.parentElement!.querySelectorAll('button')[index]?.focus();
            }}>{label}</button>
        ))}
      </div>
      {panels.map((panel, i) => (
        <div key={i} role="tabpanel" id={id + '-panel-' + i} aria-labelledby={id + '-tab-' + i} hidden={active !== i}>
          {active === i && panel}
        </div>
      ))}
    </div>
  );
}

/** Keep one slot per original block so reading positions survive switching looks.
 * Unmatched or ambiguous directives remain visible as ordinary Markdown. */
export function interactiveBlocks(note: Note, drawn: ReactNode[]) {
  if (!note.markdown) return drawn;
  const result = [...drawn];
  const markers = note.blocks.map(({ node }) => node.tag === 'p' && node.children.length === 1 &&
    typeof node.children[0] === 'string' ? node.children[0].trim() : '');
  let step = 0;
  for (let i = 0; i < markers.length; i++) {
    const marker = markers[i]!;
    const compact = /^:::(details|api|step) ([^\n]+)\n([\s\S]+)\n:::$/.exec(marker);
    const match = compact ?? /^:::(tabs|details|api|step)(?: (.+))?$/.exec(marker);
    if (!match) continue;
    const [, kind, title] = match;
    let end = i;
    if (!compact) {
      end++;
      while (end < markers.length && !markers[end]!.startsWith(':::') && !/^h[1-6]$/.test(note.blocks[end]!.node.tag)) end++;
      if (markers[end] !== ':::' || end === i + 1) continue;
    }
    if (kind === 'tabs') {
      const items = note.blocks.slice(i + 1, end);
      if (items.some(({ node }) => node.tag !== 'pre')) continue;
      const labels = items.map(({ node }, n) => exampleInfo(node.attrs['data-meta'] ?? '').label || node.attrs['data-language'] || String(n + 1));
      result[i] = <Tabs labels={labels} panels={drawn.slice(i + 1, end)} />;
    } else {
      if (!title) continue;
      const body = compact ? <p>{compact[3]}</p> : drawn.slice(i + 1, end).map((child, n) => <div key={n}>{child}</div>);
      result[i] = (
        <details className={'docs-' + kind}>
          <summary>{kind === 'step' && <b>{++step}</b>}{kind === 'api' ? <code>{title}</code> : title}</summary>
          <div>{body}</div>
        </details>
      );
    }
    result.fill(null, i + 1, end + 1);
    i = end;
  }
  const seen = new Map<string, number>();
  for (const { block, title } of note.sections) {
    const base = title.toLowerCase().trim().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, '-') || 'section';
    let slug = base;
    let n = seen.get(base) ?? 0;
    while (seen.has(slug)) slug = base + '-' + ++n;
    seen.set(base, n);
    seen.set(slug, 0);
    result[block] = <><Anchor slug={slug} />{result[block]}</>;
  }
  return result;
}

function Anchor({ slug }: { slug: string }) {
  const [feedback, setFeedback] = useState('');
  return (
    <button type="button" className="docs-anchor" data-slug={slug} aria-label={'Copy link #' + slug}
      onBlur={() => setFeedback('')} onClick={async () => {
        try {
          await navigator.clipboard.writeText('#' + slug);
          setFeedback('Copied');
        } catch {
          setFeedback('Copy failed');
        }
      }}><span aria-live="polite">{feedback || '#'}</span></button>
  );
}
