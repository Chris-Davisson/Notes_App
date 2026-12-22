import { createElement, Fragment, type ReactNode } from 'react';
import { mediaUrl } from '../../contracts/media-protocol';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { type Element, type Html, text } from '../../shared/note-html/tree';
import { resolveLinkTarget, targetSuffix, wikiKeys, wikiLookupKey } from '../../shared/references/resolve';
import { CodeExample } from './templates/docs/CodeExample';
import { SvgSequence } from '../view-renderers/SvgSequence';
import { cycleInterval } from '../view-renderers/svg-frames';

/**
 * Block: note-view (renderer). Draws semantic HTML as React elements in the
 * rich editor's markup and classes (`rich-doc.css`), never as an HTML string,
 * so nothing in a file can inject markup. Links are elements that carry their
 * target; the view that holds them decides what opens. Workspace images show
 * through `canvas-file://`, and nothing loads from the web.
 */
export interface DrawContext {
  /** Relative paths resolve from this file. */
  basePath: WsPath;
  examples?: boolean;
  workspaceId: string;
  files: WhiteboardFiles;
  /** `click` for reading views, `modifier` for Notebook Page text. Without it links are plain words. */
  links?: 'click' | 'modifier';
  /** Keep single line breaks, and let tasks be ticked (Notebook Page text). */
  editable?: boolean;
  /** How a citation looks. Without it none are shown. */
  cite?(id: string): ReactNode;
}


function wikiStatus(files: WhiteboardFiles, target: string) {
  const key = wikiLookupKey(target);
  let found = 0;
  for (const path of files.files()) if (wikiKeys(path).includes(key) && ++found > 1) break;
  return found === 0 ? 'broken' : found === 1 ? 'resolved' : 'ambiguous';
}

function picture(ctx: DrawContext, url: string, alt: string): ReactNode {
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return null;
  const path = resolveLinkTarget(ctx.basePath, url);
  const stat = path ? ctx.files.stat(path) : undefined;
  if (!path || stat?.kind !== 'file') return null;
  const src = mediaUrl(ctx.workspaceId, path, stat.mtimeMs);
  const interval = ctx.links === 'click' && /\.svg$/i.test(path) ? cycleInterval(url) : null;
  return interval
    ? <SvgSequence key={url} path={path} workspaceId={ctx.workspaceId} files={ctx.files} src={src} alt={alt} interval={interval} />
    : <img src={src} alt={alt} loading="lazy" draggable={false} />;
}

/** The picture an image element shows, or null when there is none. */
export function pictureOf(ctx: DrawContext, { attrs }: Element): ReactNode {
  const url = 'data-wiki' in attrs ? wikiPicture(ctx.files, attrs['data-wiki']!) : attrs.src;
  return url ? picture(ctx, url, attrs.alt ?? '') : null;
}

/** The workspace path a `[[picture.png]]` means, as a link from the root. */
function wikiPicture(files: WhiteboardFiles, target: string): string | null {
  const suffix = targetSuffix(target);
  const key = wikiLookupKey(target.slice(0, target.length - suffix.length));
  const path = files.files().find(p => wikiKeys(p).includes(key));
  return path ? `/${path}${suffix}` : null;
}

export function anchorProps(node?: Element): Record<string, string> {
  return node?.anchors ? { 'data-note-anchors': JSON.stringify(node.anchors) } : {};
}

export function draw(node: Html | readonly Html[], ctx: DrawContext | undefined): ReactNode {
  const all = (nodes: readonly Html[]): ReactNode => nodes.map((child, i) => <Fragment key={i}>{one(child)}</Fragment>);
  const link = (name: 'data-href' | 'data-wiki', target: string | undefined, label: string | undefined) => {
    if (!target || !ctx?.links) return {};
    const click = ctx.links === 'click';
    return {
      [name]: target, title: label === undefined ? undefined : `${click ? 'Open' : 'Ctrl/Cmd+Click to open'} ${label}`,
      ...(click ? { tabIndex: 0, role: 'link' } : {}),
    };
  };
  const wikiLink = (target: string, children: ReactNode) => {
    const base = target.slice(0, target.length - targetSuffix(target).length);
    const status = ctx ? wikiStatus(ctx.files, base) : null;
    return <span className={`rich-wikilink${status ? ` is-${status}` : ''}`} {...link('data-wiki', target, status === 'resolved' ? base : undefined)}>{children}</span>;
  };
  const one = (node: Html): ReactNode => {
    if (typeof node === 'string') {
      if (!ctx?.editable || !node.includes('\n')) return node;
      return node.split(/\r?\n/).map((line, i) => <Fragment key={i}>{i > 0 && <br />}{line}</Fragment>);
    }
    const { tag, attrs, children } = node;
    const anchors = anchorProps(node);
    switch (tag) {
      case 'a':
        if ('data-cite' in attrs) return ctx?.cite?.(attrs['data-cite']!) ?? null;
        if ('data-wiki' in attrs) return wikiLink(attrs['data-wiki']!, all(children));
        return <span {...anchors} className="rich-link" {...link('data-href', attrs.href, attrs.href)}>{all(children)}</span>;
      case 'img': {
        const wiki = attrs['data-wiki'];
        const { alt = '', src: url } = attrs;
        const drawn = ctx && pictureOf(ctx, node);
        if (drawn) return <span {...anchors} className="rich-image">{drawn}</span>;
        if (wiki !== undefined) return wikiLink(wiki, alt);
        return alt || url ? <span {...anchors} className="rich-image is-missing">{alt || url}</span> : null;
      }
      case 'pre': return ctx?.examples && ctx.links === 'click'
        ? <div {...anchors} className="docs-example"><CodeExample meta={attrs['data-meta'] ?? ''} language={attrs['data-language'] ?? ''} source={text(node)} /></div>
        : <pre {...anchors} className="rich-code" data-language={attrs['data-language']}><code>{text(node)}</code></pre>;
      case 'code': return 'data-raw' in attrs ? <code {...anchors} className="rich-raw-inline">{text(node)}</code> : <code {...anchors}>{text(node)}</code>;
      case 'table': return <table {...anchors} className="rich-table">{all(children)}</table>;
      case 'li': return 'data-checked' in attrs ? task(node, all, Boolean(ctx?.editable)) : <li {...anchors}>{all(children)}</li>;
      case 'aside': {
        const [title, ...rest] = children as Element[];
        const type = attrs['data-callout']!;
        return (
          <div {...anchors} className={`rich-callout rich-callout--${type.toLowerCase()}`} data-callout={type}>
            <div className="rich-callout__title">{all(title!.children)}</div>
            {all(rest)}
          </div>
        );
      }
      case 'br': case 'hr': return createElement(tag, anchors);
      default: {
        const { start, scope, colspan, rowspan, title } = attrs;
        return createElement(tag, {
          ...anchors, scope, title, ...(start ? { start: Number(start) } : {}),
          ...(colspan ? { colSpan: Number(colspan) || 1 } : {}), ...(rowspan ? { rowSpan: Number(rowspan) || 1 } : {}),
        }, all(children));
      }
    }
  };
  return Array.isArray(node) ? all(node as readonly Html[]) : one(node as Html);
}

function task(node: Element, all: (nodes: readonly Html[]) => ReactNode, editable: boolean) {
  const checked = node.attrs['data-checked'] === 'true';
  return (
    <li className="rich-task" data-checked={String(checked)}>
      <input type="checkbox" className="rich-task__box" checked={checked} readOnly tabIndex={editable ? 0 : -1}
        {...(editable ? { 'data-task-start': node.at?.start, 'aria-label': text(node.children[0] ?? '').trim() || 'Task' } : {})} />
      <div className="rich-task__body">{all(node.children)}</div>
    </li>
  );
}
