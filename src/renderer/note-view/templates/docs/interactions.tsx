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

interface Group { kind: string; title: string; start: number; end: number; body?: string }

/** `:::` groups in a note. Unmatched or ambiguous markers stay ordinary Markdown. */
function groupsIn(note: Note): Group[] {
  if (!note.markdown) return [];
  const groups: Group[] = [];
  const markers = note.blocks.map(({ node }) => node.tag === 'p' && node.children.length === 1 &&
    typeof node.children[0] === 'string' ? node.children[0].trim() : '');
  for (let start = 0; start < markers.length; start++) {
    const marker = markers[start]!;
    const compact = /^:::(details|api|step) ([^\n]+)\n([\s\S]+)\n:::$/.exec(marker);
    if (compact) {
      groups.push({ kind: compact[1]!, title: compact[2]!, start, end: start, body: compact[3]! });
      continue;
    }
    const [, kind, title = ''] = /^:::(tabs|details|api|step)(?: (.+))?$/.exec(marker) ?? [];
    if (!kind) continue;
    let end = start + 1;
    while (end < markers.length && !markers[end]!.startsWith(':::') && !/^h[1-6]$/.test(note.blocks[end]!.node.tag)) end++;
    if (markers[end] !== ':::' || end === start + 1) continue;
    if (kind === 'tabs' ? note.blocks.slice(start + 1, end).some(({ node }) => node.tag !== 'pre') : !title) continue;
    groups.push({ kind, title, start, end });
    start = end;
  }
  return groups;
}

const tabLabel = (note: Note, block: number) => exampleInfo(note.blocks[block]!.node.attrs['data-meta'] ?? '').label;

/** The groups for looks without tabs or folding: titles and content, without the markers. */
export function plainBlocks(note: Note, drawn: ReactNode[]) {
  const result = [...drawn];
  let step = 0;
  for (const { kind, title, start, end, body } of groupsIn(note)) {
    if (kind === 'tabs') {
      result[start] = null;
      for (let i = start + 1; i < end; i++) {
        const label = tabLabel(note, i);
        if (label) result[i] = <><p><strong>{label}</strong></p>{drawn[i]}</>;
      }
    } else {
      const name = <p><strong>{kind === 'step' && `${++step}. `}{kind === 'api' ? <code>{title}</code> : title}</strong></p>;
      result[start] = body === undefined ? name : <>{name}<p>{body}</p></>;
    }
    if (end > start) result[end] = null;
  }
  return result;
}

/** Keep one slot per original block so reading positions survive switching looks. */
export function interactiveBlocks(note: Note, drawn: ReactNode[]) {
  if (!note.markdown) return drawn;
  const result = [...drawn];
  let step = 0;
  for (const { kind, title, start, end, body } of groupsIn(note)) {
    if (kind === 'tabs') {
      const labels = note.blocks.slice(start + 1, end).map(({ node }, n) => tabLabel(note, start + 1 + n) || node.attrs['data-language'] || String(n + 1));
      result[start] = <Tabs labels={labels} panels={drawn.slice(start + 1, end)} />;
    } else {
      result[start] = (
        <details className={'docs-' + kind}>
          <summary>{kind === 'step' && <b>{++step}</b>}{kind === 'api' ? <code>{title}</code> : title}</summary>
          <div>{body === undefined ? drawn.slice(start + 1, end).map((child, n) => <div key={n}>{child}</div>) : <p>{body}</p>}</div>
        </details>
      );
    }
    result.fill(null, start + 1, end + 1);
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
