import type { Blockquote, Nodes, PhrasingContent, Root, RootContent } from 'mdast';
import { SvgSequence } from '../view-renderers/SvgSequence';
import { cycleInterval } from '../view-renderers/svg-frames';
import { Fragment, type ReactNode } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { mediaUrl } from '../../contracts/media-protocol';
import { parseMarkdown } from '../../shared/md-bridge';
import { resolveLinkTarget, targetSuffix, wikiKeys, wikiLookupKey } from '../../shared/references/resolve';

/**
 * Markdown as formatted text for a card (VISION §1 goal 2: no raw `#` or `**`
 * on screen), in the rich editor's markup and classes (`rich-doc.css`), so an
 * inert card looks like the entered one (Phase 4 decision 12). Built as React
 * elements from md-bridge's mdast, never as an HTML string, so nothing in a
 * note can inject markup. Links are inert text: a card is not a browser.
 * Images in the workspace show through `canvas-file://`.
 */
export interface CardMarkdownContext {
  /** The file relative paths resolve from: the note, or a text card's board. */
  boardPath: WsPath;
  workspaceId: string;
  files: WhiteboardFiles;
  /** Preserve single Enter line breaks and extra blank lines between blocks (Notebook Page cells). */
  preserveLineBreaks?: boolean;
  /** Links and wikilinks open on a plain click (articles), rather than Ctrl/Cmd+Click (Notebook Page cells). */
  links?: boolean;
}

const rendered = new Map<string, ReactNode>();
/** Rendered texts kept for reuse; the oldest is dropped past this. A card re-mounted by culling hits it. */
const CACHE_ENTRIES = 2000;

interface TreeContext extends CardMarkdownContext {
  sourceLine?: number;
  footnote?(id: string): ReactNode;
}

let ctx: TreeContext | null = null;
let definitions = new Map<string, string>();

export function renderMarkdown(text: string, context?: CardMarkdownContext): ReactNode {
  const key = context ? `${context.workspaceId}\u0000${context.boardPath}\u0000${context.preserveLineBreaks ? '1' : '0'}${context.links ? '1' : '0'}\u0000${text}` : text;
  const hit = rendered.get(key);
  if (hit !== undefined) {
    // Refresh its place, so the cache drops the least recently used text.
    rendered.delete(key);
    rendered.set(key, hit);
    return hit;
  }
  let out: ReactNode;
  try {
    const root = parseMarkdown(text);
    out = withMarkdownTree(root, context, () =>
      context?.preserveLineBreaks ? rootBlocksWithBlanks(root.children) : children(root.children));
  } catch {
    out = <p>{text}</p>;
  }
  // A live sequence subscribes to the current workspace's files. Never cache
  // that subscription source across workspace sessions.
  if (context?.links && text.includes('?cycle')) return out;
  rendered.set(key, out);
  if (rendered.size > CACHE_ENTRIES) rendered.delete(rendered.keys().next().value!);
  return out;
}

/** Render an already parsed document synchronously with shared link definitions.
 * Reader needs the source positions of each block and renders notes separately. */
export function withMarkdownTree<T>(root: Root, context: TreeContext | undefined, build: (draw: typeof render) => T): T {
  const previous = ctx;
  const previousDefinitions = definitions;
  ctx = context ?? null;
  definitions = new Map();
  try {
    const visit = (node: Nodes) => {
      if (node.type === 'definition') definitions.set(node.identifier, node.url);
      if ('children' in node) node.children.forEach(visit);
    };
    visit(root);
    return build(render);
  } finally {
    ctx = previous;
    definitions = previousDefinitions;
  }
}

/** Renders top-level blocks while preserving leading and extra blank lines between blocks. */
function rootBlocksWithBlanks(nodes: readonly RootContent[]): ReactNode {
  const out: ReactNode[] = [];
  let prevEndLine = 0;
  nodes.forEach((node, i) => {
    const startLine = node.position?.start.line;
    const endLine = node.position?.end.line;
    if (startLine !== undefined) {
      const extraBlanks = prevEndLine === 0 ? startLine - 1 : Math.max(0, startLine - prevEndLine - 2);
      for (let b = 0; b < extraBlanks; b++) {
        out.push(<div key={`blank-${i}-${b}`} className="nb-blank-line" aria-hidden="true" />);
      }
    }
    out.push(<Fragment key={i}>{render(node as Nodes)}</Fragment>);
    if (endLine !== undefined) prevEndLine = endLine;
  });
  return out;
}

function image(url: string | undefined, alt: string | null | undefined): ReactNode {
  if (ctx && url && !/^[a-z][a-z\d+.-]*:/i.test(url)) {
    const path = resolveLinkTarget(ctx.boardPath, url);
    const stat = path ? ctx.files.stat(path) : undefined;
    if (path && stat?.kind === 'file') {
      const src = mediaUrl(ctx.workspaceId, path, stat.mtimeMs);
      const interval = ctx.links && /\.svg$/i.test(path) && cycleInterval(url);
      return (
        <span className="rich-image">
          {interval ? <SvgSequence key={url} path={path} workspaceId={ctx.workspaceId} files={ctx.files} src={src}
            alt={alt ?? ''} interval={interval} /> : <img src={src} alt={alt ?? ''} loading="lazy" draggable={false} />}
        </span>
      );
    }
  }
  return alt || url ? <span className="rich-image is-missing">{alt || url}</span> : null;
}

function wikiStatus(target: string): string | null {
  if (!ctx) return null;
  const key = wikiLookupKey(target);
  let n = 0;
  for (const p of ctx.files.files()) if (wikiKeys(p).includes(key) && ++n > 1) break;
  return n === 0 ? 'broken' : n === 1 ? 'resolved' : 'ambiguous';
}

/** Link attributes for views that open links: the target, and a hint naming the gesture. */
function linkAttrs(attr: 'data-href' | 'data-wiki', target: string | undefined, label: string | undefined) {
  if (!target || !(ctx?.preserveLineBreaks || ctx?.links)) return {};
  const title = label === undefined ? undefined : ctx.links ? `Open ${label}` : `Ctrl/Cmd+Click to open ${label}`;
  return { [attr]: target, title, ...(ctx?.footnote ? { tabIndex: 0, role: 'link' } : {}) };
}

function children(nodes: readonly RootContent[] | readonly Nodes[]): ReactNode {
  return nodes.map((node, i) => <Fragment key={i}>{render(node as Nodes)}</Fragment>);
}

function taskLabel(node: Nodes): string {
  if ('value' in node) return node.value;
  if ('children' in node) return node.children.map(taskLabel).join('');
  return node.type === 'image' ? node.alt ?? '' : '';
}

function render(node: Nodes): ReactNode {
  const line = ctx?.sourceLine ? ctx.sourceLine + (node.position?.start.line ?? 1) - 1
    : ctx?.footnote ? node.position?.start.line : undefined;
  const passage = line && node.position ? {
    'data-source-line': line, 'data-end-line': line + node.position.end.line - node.position.start.line,
    'data-column': node.position.start.column, 'data-end-column': node.position.end.column,
  } : {};
  switch (node.type) {
    case 'root':
      return children(node.children);
    case 'footnoteReference':
      return ctx?.footnote?.(node.identifier) ?? null;
    case 'paragraph':
      return <p {...passage}>{children(node.children)}</p>;
    case 'heading': {
      const H = `h${Math.min(node.depth, 6)}` as 'h1';
      return <H {...passage}>{children(node.children)}</H>;
    }
    case 'text': {
      if (!ctx?.preserveLineBreaks || !node.value.includes('\n')) return node.value;
      const lines = node.value.split(/\r?\n/);
      return lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {line}
        </Fragment>
      ));
    }
    case 'emphasis':
      return <em>{children(node.children)}</em>;
    case 'strong':
      return <strong>{children(node.children)}</strong>;
    case 'delete':
      return <del>{children(node.children)}</del>;
    case 'inlineCode':
      return <code>{node.value}</code>;
    case 'code':
      return (
        <pre {...passage} className="rich-code" data-language={node.lang ?? ''}>
          <code>{node.value}</code>
        </pre>
      );
    case 'blockquote':
      return callout(node) ?? <blockquote>{children(node.children)}</blockquote>;
    case 'list': {
      const L = node.ordered ? 'ol' : 'ul';
      return <L {...(node.ordered && node.start != null && node.start !== 1 ? { start: node.start } : {})}>{children(node.children)}</L>;
    }
    case 'listItem':
      return (
        node.checked != null ? (
          <li className="rich-task" data-checked={String(node.checked)}>
            <input
              type="checkbox"
              className="rich-task__box"
              checked={node.checked}
              readOnly
              tabIndex={ctx?.preserveLineBreaks ? 0 : -1}
              {...(ctx?.preserveLineBreaks ? {
                'data-task-start': node.position?.start.offset,
                'aria-label': taskLabel(node.children[0] ?? node).trim() || 'Task',
              } : {})}
            />
            <div className="rich-task__body">{children(node.children)}</div>
          </li>
        ) : (
          <li>{children(node.children)}</li>
        )
      );
    case 'thematicBreak':
      return <hr />;
    case 'break':
      return <br />;
    case 'link':
      return (
        <span className="rich-link" {...linkAttrs('data-href', node.url, node.url)}>
          {children(node.children)}
        </span>
      );
    case 'linkReference': {
      const href = definitions.get(node.identifier);
      return (
        <span className="rich-link" {...linkAttrs('data-href', href, href)}>
          {children(node.children)}
        </span>
      );
    }
    case 'image':
      return image(node.url, node.alt);
    case 'imageReference':
      return image(definitions.get(node.identifier), node.alt);
    case 'wikiLink': {
      const [target = '', alias] = node.value.split('|');
      const suffix = targetSuffix(target);
      const base = target.slice(0, target.length - suffix.length);
      if (node.embed && ctx && /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i.test(base)) {
        const path = ctx.files.files().find((p) => wikiKeys(p).includes(wikiLookupKey(base)));
        if (path) return image(`/${path}${suffix}`, alias ?? base);
      }
      const status = wikiStatus(base);
      return (
        <span
          className={`rich-wikilink${status ? ` is-${status}` : ''}`}
          {...linkAttrs('data-wiki', target, status === 'resolved' ? base : undefined)}
        >
          {alias ?? target}
        </span>
      );
    }
    case 'table':
      return (
        <table {...passage} className="rich-table">
          <tbody>
            {node.children.map((row, r) => (
              <tr key={r}>
                {row.children.map((cell, c) => (r === 0 ? <th key={c}>{children(cell.children)}</th> : <td key={c}>{children(cell.children)}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'html':
      return <code className="rich-raw-inline">{node.value}</code>;
    default:
      // Frontmatter, definitions, footnotes: nothing to show on a card.
      return null;
  }
}

/** `> [!type] Title` as a callout, the way the rich editor shows it (md-bridge's `calloutToPm`, display only). */
function callout(node: Blockquote): ReactNode | null {
  const first = node.children[0];
  const head = first?.type === 'paragraph' ? first.children[0] : undefined;
  if (!first || first.type !== 'paragraph' || head?.type !== 'text') return null;
  const m = /^\[!([A-Za-z][\w-]*)\]([+-]?)(?=$|[ \r\n])/.exec(head.value);
  if (!m) return null;
  const after = head.value.slice(m[0].length);
  const nl = after.indexOf('\n');
  const titleText = (nl < 0 ? after : after.slice(0, nl)).trim();
  const rest: PhrasingContent[] = nl < 0 ? first.children.slice(1) : [{ type: 'text', value: after.slice(nl + 1) }, ...first.children.slice(1)];
  const title: PhrasingContent[] = nl < 0 ? [{ type: 'text', value: titleText }, ...rest] : [{ type: 'text', value: titleText }];
  const type = m[1]!;
  return (
    <div className={`rich-callout rich-callout--${type.toLowerCase()}`} data-callout={type}>
      <div className="rich-callout__title">{titleText || nl >= 0 || rest.length ? children(title) : type}</div>
      {nl >= 0 && <p>{children(rest)}</p>}
      {children(node.children.slice(1))}
    </div>
  );
}
