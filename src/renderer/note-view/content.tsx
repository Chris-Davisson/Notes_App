import { createElement, Fragment, type HTMLAttributes, type ReactNode, type RefAttributes } from 'react';
import type { Note, Section } from '../../shared/note-html/note';
import { type Element, elements, type Html, isBlank, isElement, text } from '../../shared/note-html/tree';
import { Icon } from '../styles/Icon';
import { anchorProps, draw, type DrawContext, pictureOf } from './draw';

/** What a slot's own attributes say, such as `<note-contents heading="Contents">`. */
export type Slot = (attrs: Record<string, string>) => ReactNode;
type Host<T extends HTMLElement> = HTMLAttributes<T> & RefAttributes<T>;

/** The template with its slots filled. A wrapper with nothing in it is left out. */
export function fill(layout: readonly Html[], slots: Partial<Record<string, Slot>>, main: Host<HTMLDivElement> = {}, article: Host<HTMLElement> = {}): ReactNode {
  const one = (node: Html, key: number): ReactNode => {
    if (typeof node === 'string') return node.trim() ? node : null;
    const { tag, attrs, children } = node;
    if (tag.startsWith('note-')) {
      const drawn = slots[tag.slice(5)]?.(attrs);
      return drawn ? <Fragment key={key}>{drawn}</Fragment> : null;
    }
    const inside = children.map(one);
    if (inside.length && !inside.some(Boolean)) return null;
    if (tag === 'main') return <div key={key} {...main} className={`note-scroll ${attrs.class ?? ''}`}>{inside}</div>;
    if (tag === 'article') return <article key={key} {...article} className={`note-page ${attrs.class ?? ''}`}>{inside}</article>;
    // The header is where reading starts, so it counts as a place on the page.
    const place = tag === 'header' ? { 'data-block': -1, 'data-section': '' } : {};
    return createElement(tag, { key, className: attrs.class, ...place }, ...inside);
  };
  return layout.map(one);
}

/** Marks a property's text with its line, for double-click. */
const field = (note: Note, name: string, line: number | undefined) =>
  note.markdown && line ? { 'data-field': name, 'data-field-line': line } : {};

function Figure({ node, note, ctx, cover }: { node: Element; note: Note; ctx: DrawContext; cover?: boolean }) {
  const caption = node.children.find((child): child is Element => isElement(child) && child.tag === 'figcaption');
  const label = caption ? text(caption).trim() : '';
  const { at } = node;
  return (
    <figure {...anchorProps(node)} {...(cover ? field(note, 'image', note.head.lines.image) : ctx.lines && at ? { 'data-source-line': at.line } : {})}>
      <div className="note-picture">
        {draw(node.children.filter(child => child !== caption), ctx)}
        {ctx.lines && <button type="button" className="note-enlarge" aria-label={label ? `Enlarge image, ${label}` : 'Enlarge image'} />}
      </div>
      {ctx.lines && note.markdown && <button type="button" className="note-remove" data-start={at?.start} data-end={at?.end}
        aria-label={cover ? 'Remove cover' : 'Remove image'} title="Remove image from note">×</button>}
      {caption && <figcaption {...anchorProps(caption)}>{draw(caption.children, ctx)}</figcaption>}
    </figure>
  );
}

/** One picture, with or without a link around it. Other figures are drawn as they are. */
function isPicture(node: Element) {
  const [picture, ...more] = node.children.filter(child => !isBlank(child) && !(isElement(child) && child.tag === 'figcaption'));
  return !more.length && picture !== undefined && !text(picture).trim() && [...elements([picture])].filter(el => el.tag === 'img').length === 1;
}

function drawBlock(node: Element, note: Note, ctx: DrawContext): ReactNode {
  const items = 'data-figures' in node.attrs ? node.children.filter(isElement) : node.tag === 'figure' ? [node] : [];
  if (!items.length || !items.every(isPicture)) return draw(node, ctx);
  return <div {...anchorProps(node)} className="note-figures">{items.map((item, i) => <Figure key={i} node={item} note={note} ctx={ctx} />)}</div>;
}

/** Everything in the note as React, drawn once and placed by a template.
 * `ctx.lines` makes it interactive; without it nothing can be focused or clicked. */
export function drawNote(note: Note, context: DrawContext) {
  const { lines } = context;
  const cite = (id: string) => {
    const number = note.notes.get(id)?.number;
    return <sup className="note-cite">{lines ? <button type="button" data-cite={id} aria-label={`Side note ${number}`}>{number}</button> : <span>{number}</span>}</sup>;
  };
  const ctx: DrawContext = { ...context, cite };
  const cover = note.cover && pictureOf(ctx, note.cover.children[0] as Element) ? <Figure cover node={note.cover} note={note} ctx={ctx} /> : null;
  return {
    cover,
    title: note.titleBlock ? draw(note.titleBlock.node.children, ctx) : note.title,
    blocks: note.blocks.map(block => drawBlock(block.node, note, ctx)),
    notes: new Map([...note.notes].map(([id, { body }]) => [id, draw(body, ctx)])),
    facts: note.facts.map(fact => ({ ...fact, values: fact.values.map(value => draw(value, { ...ctx, lines: false })) })),
  };
}
export type Drawn = ReturnType<typeof drawNote>;

export function Contents({ sections, current, jump, heading }: { sections: readonly Section[]; current?: number; jump?(block: number): void; heading?: string | undefined }) {
  const top = Math.min(...sections.map(s => s.depth));
  return (
    <nav className="note-contents" aria-label="Contents">
      {heading && <p className="note-contents-heading"><Icon name="bullet" />{heading}</p>}
      <ol>
        {sections.map(({ title, depth, block }) => (
          <li key={block} style={{ ['--level' as string]: depth - top }}>
            {jump ? <button type="button" data-depth={depth} aria-current={current === block ? 'location' : undefined} onClick={() => jump(block)}>{title}</button> : <span>{title}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The slots that only show the note. The view adds the ones that do something. */
export function noteSlots(note: Note, drawn: Drawn, live: boolean): Partial<Record<string, Slot>> {
  const { head } = note;
  return {
    title: () => <h1 className="note-title" {...anchorProps(note.titleBlock?.node)} {...(live ? field(note, 'title', note.titleLine) : {})}>{drawn.title}</h1>,
    summary: () => head.summary ? <p className="note-summary" {...(live ? field(note, 'summary', head.lines.summary) : {})}>{head.summary}</p> : null,
    cover: () => drawn.cover && <div className="note-cover note-figures">{drawn.cover}</div>,
    tags: () => head.aliases.length || head.tags.length ? (
      <div className="note-tags">
        {head.aliases.length > 0 && <span className="note-aliases">Also known as {head.aliases.join(', ')}</span>}
        {head.tags.map(tag => <span key={tag} className="note-tag">{tag}</span>)}
      </div>
    ) : null,
    facts: attrs => {
      const cover = 'cover' in attrs && drawn.cover;
      return cover || drawn.facts.length ? (
        <table className="note-facts" data-testid="article-infobox">
          <thead><tr><th colSpan={2}>{note.title}</th></tr></thead>
          <tbody>
            {cover && <tr><td colSpan={2} className="note-facts-cover">{cover}</td></tr>}
            {drawn.facts.map(({ key, label, line, values }) => (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td {...(live ? field(note, key, line) : {})}>{values.length > 1 ? values.map((value, i) => <div key={i}>{value}</div>) : values[0]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null;
    },
    contents: attrs => {
      const sections = 'title' in attrs ? [{ title: note.title, depth: 1, block: -1 }, ...note.sections] : note.sections;
      return sections.length > 1 ? <Contents sections={sections} heading={attrs.heading} /> : null;
    },
    body: ({ part }) => inPart(note, part).map(i => <Block key={i} index={i} note={note} live={live}>{drawn.blocks[i]}</Block>),
    notes: ({ heading }) => note.notes.size ? (
      <section className="note-ends">
        {heading && <h2>{heading}</h2>}
        <ol>
          {[...note.notes].map(([id, { number }]) => (
            <li key={id} data-note={id} tabIndex={live ? -1 : undefined}>
              {drawn.notes.get(id)}
              {live && <button type="button" className="note-return" title="Back to the text" aria-label={`Back from side note ${number}`}>↩</button>}
            </li>
          ))}
        </ol>
      </section>
    ) : null,
  };
}

/** The blocks `<note-body part="lead">` or `part="rest"` holds. */
export const inPart = (note: Note, part: string | undefined) =>
  note.blocks.map((_, i) => i).filter(i => part === undefined || (part === 'lead') === (i < note.split));

/** A block's text, and beside it whatever the view adds. */
export function Block({ index, note, live, id, before, after, children }: { index: number; note: Note; live: boolean; id?: string; before?: ReactNode; after?: ReactNode; children: ReactNode }) {
  const { node, wide } = note.blocks[index]!;
  const heading = note.sections.some(section => section.block === index);
  return (
    <div {...(live ? { 'data-block': index, 'data-section': heading ? '' : undefined, 'data-source-line': node.at?.line } : {})}>
      <div className="note-anchor">
        {before}
        {children && <div {...(live ? { id, 'data-prose': index } : {})} className={wide ? 'note-wide' : undefined}>{children}</div>}
      </div>
      {after}
    </div>
  );
}
