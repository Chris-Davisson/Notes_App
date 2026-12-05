import { syntaxTree } from '@codemirror/language';
import type { EditorState, Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { CALLOUT, frontmatterEnd } from './syntax';

/**
 * Block: markdown-view. Live preview (Phase 8 decision 3): the text on disk
 * is what the editor holds; decorations style it and hide its syntax marks
 * everywhere except where you are editing. Block marks (`#`, `>`, bullets,
 * task boxes, rules) show on the lines the selection touches; inline marks
 * (emphasis, code, links) show while the selection touches that element. An
 * unfocused editor shows no marks at all.
 *
 * `previewSpecs` is pure over an `EditorState`, so it tests without a DOM;
 * `toDecorations` turns its specs into CodeMirror decorations.
 */

/** How the preview resolves links and images; the view supplies it from the note's folder and the workspace's files. */
export interface PreviewLinks {
  /** A link destination: `file` when it names a workspace file that exists, `broken` when it names one that does not. */
  link(href: string): 'external' | 'file' | 'broken' | 'none';
  /** A wikilink's value (`Note#Heading|Alias`). */
  wiki(value: string): 'resolved' | 'ambiguous' | 'broken';
  /** An image source's display URL, or null when it cannot be shown. */
  image(src: string): string | null;
}

export type PreviewSpec =
  | { type: 'hide'; from: number; to: number }
  | { type: 'mark'; from: number; to: number; cls: string; attrs?: Record<string, string> }
  | { type: 'line'; at: number; cls: string }
  | { type: 'bullet'; from: number; to: number }
  | { type: 'checkbox'; from: number; to: number; checked: boolean }
  | { type: 'image'; from: number; to: number; url: string; alt: string; replace: boolean }
  | { type: 'frontmatter'; from: number; to: number; lines: number };

export interface PreviewInput {
  state: EditorState;
  /** Ranges to decorate (the viewport); the whole document when omitted. */
  ranges?: readonly { from: number; to: number }[];
  focused: boolean;
  links: PreviewLinks;
}

const HEADING = /^(?:ATX|Setext)Heading(\d)$/;
const BLANK_AFTER_MARK = /[ \t]/;

export function previewSpecs({ state, ranges, focused, links }: PreviewInput): PreviewSpec[] {
  const { doc } = state;
  const specs: PreviewSpec[] = [];
  const sel = state.selection.ranges;
  const activeLines = new Set<number>();
  if (focused) {
    for (const r of sel) {
      const last = doc.lineAt(r.to).number;
      for (let n = doc.lineAt(r.from).number; n <= last; n++) activeLines.add(n);
    }
  }
  const lineActive = (pos: number) => activeLines.has(doc.lineAt(pos).number);
  const spanActive = (from: number, to: number) => {
    for (let n = doc.lineAt(from).number, last = doc.lineAt(to).number; n <= last; n++) if (activeLines.has(n)) return true;
    return false;
  };
  const touched = (from: number, to: number) => focused && sel.some((r) => r.from <= to && r.to >= from);
  const lineClass = (from: number, to: number, cls: string) => {
    for (let n = doc.lineAt(from).number, last = doc.lineAt(to).number; n <= last; n++) specs.push({ type: 'line', at: doc.line(n).from, cls });
  };
  /** Hides a block mark and the blank after it (`# `, `> `, `- `). */
  const hideMark = (from: number, to: number) => {
    const end = to < doc.length && BLANK_AFTER_MARK.test(doc.sliceString(to, to + 1)) ? to + 1 : to;
    if (end > from) specs.push({ type: 'hide', from, to: end });
  };
  const text = (n: { from: number; to: number }) => doc.sliceString(n.from, n.to);

  // The frontmatter is the frontmatter field's (`frontmatterSpecs`); its lines parse as a rule and a heading here.
  const fmEnd = frontmatterEnd(doc);

  const tree = syntaxTree(state);
  for (const { from, to } of ranges ?? [{ from: 0, to: doc.length }]) {
    tree.iterate({
      from,
      to,
      enter: (ref) => {
        if (fmEnd >= 0 && ref.from <= fmEnd) return ref.to <= fmEnd ? false : undefined;
        const node = ref.node;
        const name = ref.name;
        const heading = HEADING.exec(name);
        if (heading) {
          const setext = name.startsWith('Setext');
          const marks = node.getChildren('HeaderMark');
          const contentEnd = setext && marks[0] ? doc.lineAt(marks[0].from).from - 1 : node.to;
          lineClass(node.from, Math.max(node.from, contentEnd), `md-h md-h${heading[1]}`);
          if (!spanActive(node.from, node.to)) {
            for (const m of marks) {
              if (setext) specs.push({ type: 'hide', from: m.from, to: m.to });
              else if (m.from === node.from) hideMark(m.from, m.to);
              else specs.push({ type: 'hide', from: node.from + trimmedLength(doc.sliceString(node.from, m.from)), to: m.to });
            }
          }
          return undefined;
        }
        switch (name) {
          case 'Blockquote': {
            if (node.parent?.name === 'Blockquote') return undefined;
            const callout = CALLOUT.exec(doc.lineAt(node.from).text);
            lineClass(node.from, node.to, callout ? `md-quote md-callout md-callout--${callout[1]!.toLowerCase()}` : 'md-quote');
            if (callout) {
              const line = doc.lineAt(node.from);
              const start = line.text.indexOf('[!');
              specs.push({ type: 'mark', from: line.from + start, to: line.from + start + callout[0].length - callout[0].indexOf('[!'), cls: 'md-callout__marker' });
            }
            return undefined;
          }
          case 'QuoteMark':
            if (!lineActive(ref.from)) hideMark(ref.from, ref.to);
            return undefined;
          case 'ListMark': {
            const item = node.parent;
            const ordered = item?.parent?.name === 'OrderedList';
            if (ordered) specs.push({ type: 'mark', from: ref.from, to: ref.to, cls: 'md-list-number' });
            else if (!lineActive(ref.from)) {
              if (item?.getChild('Task')) hideMark(ref.from, ref.to);
              else specs.push({ type: 'bullet', from: ref.from, to: ref.to });
            }
            return undefined;
          }
          case 'Task': {
            const marker = node.getChild('TaskMarker');
            if (!marker) return undefined;
            const checked = /x/i.test(text(marker));
            if (checked) specs.push({ type: 'mark', from: marker.to, to: node.to, cls: 'md-task-done' });
            if (!lineActive(marker.from)) {
              const after = marker.to < doc.length && doc.sliceString(marker.to, marker.to + 1) === ' ' ? marker.to + 1 : marker.to;
              specs.push({ type: 'checkbox', from: marker.from, to: after, checked });
            }
            return undefined;
          }
          case 'HorizontalRule':
            specs.push({ type: 'line', at: doc.lineAt(ref.from).from, cls: 'md-hr' });
            if (!lineActive(ref.from)) specs.push({ type: 'hide', from: ref.from, to: ref.to });
            return false;
          case 'FencedCode': {
            const first = doc.lineAt(node.from);
            const last = doc.lineAt(node.to);
            lineClass(node.from, node.to, 'md-codeblock');
            specs.push({ type: 'line', at: first.from, cls: 'md-codeblock--first' });
            specs.push({ type: 'line', at: last.from, cls: 'md-codeblock--last' });
            if (!spanActive(node.from, node.to)) {
              for (const m of node.getChildren('CodeMark')) specs.push({ type: 'hide', from: m.from, to: m.to });
              const info = node.getChild('CodeInfo');
              if (info) specs.push({ type: 'mark', from: info.from, to: info.to, cls: 'md-codeblock__lang' });
            }
            return false;
          }
          case 'CodeBlock':
            lineClass(node.from, node.to, 'md-codeblock md-codeblock--indented');
            return false;
          case 'Table':
            lineClass(node.from, node.to, 'md-table');
            for (const d of node.getChildren('TableDelimiter')) if (doc.lineAt(d.from).from === d.from) specs.push({ type: 'line', at: d.from, cls: 'md-table--delimiter' });
            if (node.firstChild?.name === 'TableHeader') specs.push({ type: 'line', at: doc.lineAt(node.from).from, cls: 'md-table--head' });
            return undefined;
          case 'TableDelimiter':
            specs.push({ type: 'mark', from: ref.from, to: ref.to, cls: 'md-table__pipe' });
            return undefined;
          case 'HTMLBlock':
          case 'CommentBlock':
            lineClass(node.from, node.to, 'md-html-block');
            return false;
          case 'HTMLTag':
          case 'Comment':
            specs.push({ type: 'mark', from: ref.from, to: ref.to, cls: 'md-html' });
            return false;
          case 'Emphasis':
          case 'StrongEmphasis':
          case 'Strikethrough':
            specs.push({ type: 'mark', from: ref.from, to: ref.to, cls: name === 'Emphasis' ? 'md-em' : name === 'StrongEmphasis' ? 'md-strong' : 'md-strike' });
            if (!touched(ref.from, ref.to)) for (const m of node.getChildren(name === 'Strikethrough' ? 'StrikethroughMark' : 'EmphasisMark')) specs.push({ type: 'hide', from: m.from, to: m.to });
            return undefined;
          case 'InlineCode':
            specs.push({ type: 'mark', from: ref.from, to: ref.to, cls: 'md-code' });
            if (!touched(ref.from, ref.to)) for (const m of node.getChildren('CodeMark')) specs.push({ type: 'hide', from: m.from, to: m.to });
            return false;
          case 'Link':
            linkSpecs(node);
            return undefined;
          case 'Image':
            imageSpecs(node);
            return false;
          case 'Autolink': {
            const url = node.getChild('URL');
            if (url) specs.push(linkMark(url.from, url.to, text(url)));
            if (!touched(ref.from, ref.to)) for (const m of node.getChildren('LinkMark')) specs.push({ type: 'hide', from: m.from, to: m.to });
            return false;
          }
          case 'URL':
            // A bare GFM autolink; URLs inside links and images are handled with their parent.
            if (!/^(?:Link|Image|Autolink|LinkReference)$/.test(node.parent?.name ?? '')) specs.push(linkMark(ref.from, ref.to, text(ref)));
            return false;
          case 'LinkLabel':
          case 'LinkTitle':
          case 'LinkReference':
            return false;
          case 'WikiLink':
            wikiSpecs(node);
            return false;
          case 'Escape':
            if (!touched(ref.from, ref.to)) specs.push({ type: 'hide', from: ref.from, to: ref.from + 1 });
            return false;
          default:
            return undefined;
        }
      },
    });
  }
  return specs;

  function linkMark(from: number, to: number, href: string): PreviewSpec {
    const status = links.link(href);
    return { type: 'mark', from, to, cls: status === 'broken' ? 'md-link md-link--broken' : 'md-link', attrs: { 'data-href': href } };
  }

  function linkSpecs(node: SyntaxNode) {
    const marks = node.getChildren('LinkMark');
    const open = marks[0];
    const close = marks[1];
    const url = node.getChild('URL');
    const label = node.getChild('LinkLabel');
    // `[text]` alone is a shortcut reference only when a definition exists; md-bridge keeps it, and so does the preview.
    if (!open || !close || (!url && !label)) return;
    const href = url ? unbracket(text(url)) : label ? `#ref:${text(label).slice(1, -1)}` : '';
    if (close.from > open.to) specs.push(url ? linkMark(open.to, close.from, href) : { type: 'mark', from: open.to, to: close.from, cls: 'md-link' });
    if (!touched(node.from, node.to)) {
      specs.push({ type: 'hide', from: open.from, to: open.to });
      specs.push({ type: 'hide', from: close.from, to: node.to });
    } else if (close.to < node.to) {
      specs.push({ type: 'mark', from: close.to, to: node.to, cls: 'md-link-source' });
    }
  }

  function imageSpecs(node: SyntaxNode) {
    const marks = node.getChildren('LinkMark');
    const url = node.getChild('URL');
    const src = url ? unbracket(text(url)) : '';
    const alt = marks[0] && marks[1] ? doc.sliceString(marks[0].to, marks[1].from) : '';
    const shown = src ? links.image(src) : null;
    const active = touched(node.from, node.to);
    if (shown) specs.push({ type: 'image', from: node.from, to: node.to, url: shown, alt, replace: !active });
    if (!shown || active) specs.push({ type: 'mark', from: node.from, to: node.to, cls: shown ? 'md-image-source' : 'md-image-source md-link--broken' });
  }

  function wikiSpecs(node: SyntaxNode) {
    const marks = node.getChildren('WikiMark');
    const open = marks[0];
    const close = marks[1];
    if (!open || !close) return;
    const value = doc.sliceString(open.to, close.from);
    const embed = doc.sliceString(open.from, open.from + 1) === '!';
    const image = embed ? links.image(value.split('|')[0]!.trim()) : null;
    const active = touched(node.from, node.to);
    if (image) {
      specs.push({ type: 'image', from: node.from, to: node.to, url: image, alt: value, replace: !active });
      if (active) specs.push({ type: 'mark', from: node.from, to: node.to, cls: 'md-image-source' });
      return;
    }
    const status = links.wiki(value);
    const bar = value.indexOf('|');
    const shownFrom = !active && bar >= 0 ? open.to + bar + 1 : open.to;
    specs.push({ type: 'mark', from: shownFrom, to: close.from, cls: `md-link md-wikilink md-wikilink--${status}`, attrs: { 'data-wiki': value } });
    if (!active) {
      specs.push({ type: 'hide', from: open.from, to: shownFrom });
      specs.push({ type: 'hide', from: close.from, to: close.to });
    }
  }
}

/** The frontmatter's preview: its lines as source while the selection is in them, else one collapsed Properties strip. */
export function frontmatterSpecs(state: EditorState, focused: boolean): PreviewSpec[] {
  const { doc } = state;
  const end = frontmatterEnd(doc);
  if (end < 0) return [];
  const last = doc.lineAt(end).number;
  const active = focused && state.selection.ranges.some((r) => doc.lineAt(r.from).number <= last);
  if (!active) return [{ type: 'frontmatter', from: 0, to: end, lines: last }];
  const specs: PreviewSpec[] = [];
  for (let n = 1; n <= last; n++) specs.push({ type: 'line', at: doc.line(n).from, cls: 'md-frontmatter' });
  return specs;
}

/** `<a b.md>` destinations keep their brackets in the syntax tree. */
const unbracket = (url: string) => (url.startsWith('<') && url.endsWith('>') ? url.slice(1, -1) : url);
/** Length of `s` without its trailing blanks (where a closing `#` sequence's spaces begin). */
const trimmedLength = (s: string) => s.replace(/[ \t]+$/, '').length;

/* ------------------------------------------------------------- decorations */

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'md-bullet';
    el.textContent = '•';
    return el;
  }
}

/** A task box. A press toggles the `[ ]` it stands for as a text edit and keeps the caret where it was. */
class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'md-task-box';
    box.checked = this.checked;
    box.tabIndex = -1;
    box.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (!view.state.facet(EditorView.editable)) return;
      const at = view.posAtDOM(box);
      const marker = view.state.doc.sliceString(at, at + 3);
      if (!/^\[[ xX]\]$/.test(marker)) return;
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: this.checked ? ' ' : 'x' }, userEvent: 'input.toggle' });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly alt: string,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.url === this.url && other.alt === this.alt;
  }
  toDOM() {
    const img = document.createElement('img');
    img.className = 'md-image';
    img.src = this.url;
    img.alt = this.alt;
    img.draggable = false;
    return img;
  }
  ignoreEvent() {
    return false;
  }
}

class FrontmatterWidget extends WidgetType {
  constructor(readonly lines: number) {
    super();
  }
  eq(other: FrontmatterWidget) {
    return other.lines === this.lines;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'md-frontmatter-strip';
    el.dataset.testid = 'md-frontmatter';
    el.textContent = 'Properties';
    el.title = 'Edit the frontmatter';
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.state.doc.line(2).from } });
      view.focus();
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const hidden = Decoration.replace({});
const lineDecos = new Map<string, Decoration>();
const markDecos = new Map<string, Decoration>();

export function toDecorations(specs: readonly PreviewSpec[]): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const s of specs) {
    switch (s.type) {
      case 'hide':
        if (s.to > s.from) out.push(hidden.range(s.from, s.to));
        break;
      case 'mark':
        if (s.to > s.from) out.push(markFor(s.cls, s.attrs).range(s.from, s.to));
        break;
      case 'line': {
        let deco = lineDecos.get(s.cls);
        if (!deco) lineDecos.set(s.cls, (deco = Decoration.line({ class: s.cls })));
        out.push(deco.range(s.at));
        break;
      }
      case 'bullet':
        out.push(bullet.range(s.from, s.to));
        break;
      case 'checkbox':
        out.push(Decoration.replace({ widget: new CheckboxWidget(s.checked) }).range(s.from, s.to));
        break;
      case 'image':
        if (s.replace) out.push(Decoration.replace({ widget: new ImageWidget(s.url, s.alt) }).range(s.from, s.to));
        else out.push(Decoration.widget({ widget: new ImageWidget(s.url, s.alt), side: 1 }).range(s.to));
        break;
      case 'frontmatter':
        out.push(Decoration.replace({ widget: new FrontmatterWidget(s.lines), block: true }).range(s.from, s.to));
        break;
    }
  }
  return Decoration.set(out, true);
}

function markFor(cls: string, attrs?: Record<string, string>): Decoration {
  if (attrs) return Decoration.mark({ class: cls, attributes: attrs });
  let deco = markDecos.get(cls);
  if (!deco) markDecos.set(cls, (deco = Decoration.mark({ class: cls })));
  return deco;
}
