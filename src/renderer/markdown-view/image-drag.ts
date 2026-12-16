import { syntaxTree } from '@codemirror/language';
import { ChangeSet, type ChangeSpec, EditorState, type Text } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { behavior } from '../../shared/config';
import { frontmatterEnd } from './syntax';

/**
 * Drag a shown image to move it. An image alone on its line moves as that
 * line, between lines; an image inside text moves to the character dropped
 * on. A press without movement still places the caret, as a click does.
 */

export interface Span {
  from: number;
  to: number;
}

/** Whether the image is the only thing on its line, apart from spaces. */
export function ownsLine(doc: Text, span: Span): boolean {
  const line = doc.lineAt(span.from);
  return span.to <= line.to && line.text.slice(0, span.from - line.from).trim() === '' && line.text.slice(span.to - line.from).trim() === '';
}

/**
 * Moves line `from` to just before line `before` (`doc.lines + 1` is the end).
 * An image that is a paragraph of its own (blank or no line on each side)
 * takes one of those blank lines with it and gets blank lines where it
 * lands, so it stays its own paragraph. Null when nothing would change.
 */
export function moveLine(doc: Text, from: number, before: number, lineBreak: string): ChangeSpec[] | null {
  if (before < 1 || before > doc.lines + 1) return null;
  const blank = (n: number) => n < 1 || n > doc.lines || doc.line(n).text.trim() === '';
  const filled = (n: number) => n >= 1 && n <= doc.lines && !blank(n);
  const own = blank(from - 1) && blank(from + 1);
  let first = from;
  let last = from;
  if (own && from < doc.lines && blank(from + 1)) last = from + 1;
  else if (own && from > 1 && blank(from - 1)) first = from - 1;
  if (before >= first && before <= last + 1) return null;
  const text = doc.line(from).text;
  const remove = last < doc.lines
    ? { from: doc.line(first).from, to: doc.line(last + 1).from }
    : first > 1 ? { from: doc.line(first - 1).to, to: doc.line(last).to } : { from: 0, to: doc.length };
  // Dropped after a final empty line: land before it, so the note still ends with a line break.
  const at = before > doc.lines && doc.lines > 1 && doc.line(doc.lines).text === '' && doc.lines > last + 1 ? doc.lines : before;
  let insert: { from: number; insert: string };
  if (at > doc.lines) insert = { from: doc.length, insert: lineBreak + (own && filled(doc.lines) ? lineBreak : '') + text };
  else if (own) insert = { from: doc.line(at).from, insert: (filled(at - 1) ? lineBreak : '') + text + lineBreak + (filled(at) ? lineBreak : '') };
  else insert = { from: doc.line(at).from, insert: text + lineBreak };
  const changes = [remove, insert].sort((x, y) => x.from - y.from);
  return ChangeSet.of(changes, doc.length).apply(doc).eq(doc) ? null : changes;
}

/** Moves the image source to `pos`. Null when `pos` is inside or at the edge of it. */
export function moveInline(doc: Text, span: Span, pos: number): ChangeSpec[] | null {
  if (pos >= span.from && pos <= span.to) return null;
  return [{ from: span.from, to: span.to }, { from: pos, insert: doc.sliceString(span.from, span.to) }];
}

/** The `Image` or embed (`![[…]]`) source an image widget at `pos` shows. */
function imageAt(state: EditorState, pos: number): Span | null {
  for (const side of [1, -1] as const) {
    for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, side); node; node = node.parent) {
      if ((node.name === 'Image' || node.name === 'WikiLink') && (node.from === pos || node.to === pos)) return { from: node.from, to: node.to };
    }
  }
  return null;
}

type Drop = { kind: 'line'; before: number } | { kind: 'inline'; pos: number };

class ImageDrag {
  private press: { x: number; y: number; img: HTMLElement; span: Span; block: boolean } | null = null;
  private dragging = false;
  private drop: Drop | null = null;
  private marker: HTMLElement | null = null;
  private ghost: HTMLElement | null = null;
  private scrollFrame = 0;
  private pointer = { x: 0, y: 0 };

  constructor(private readonly view: EditorView) {}

  update(update: ViewUpdate) {
    // Reloads and edits invalidate both the source and the drop coordinates.
    if (this.press && (update.docChanged || update.state.readOnly || !update.state.facet(EditorView.editable))) this.finish();
  }

  down(event: MouseEvent): boolean {
    const img = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('.md-image') : null;
    if (!img || event.button !== 0 || event.detail > 1 || !this.view.state.facet(EditorView.editable) || this.view.state.readOnly) return false;
    const span = imageAt(this.view.state, this.view.posAtDOM(img));
    if (!span) return false;
    event.preventDefault();
    this.press = { x: event.clientX, y: event.clientY, img, span, block: ownsLine(this.view.state.doc, span) };
    window.addEventListener('mousemove', this.move);
    window.addEventListener('mouseup', this.up);
    window.addEventListener('keydown', this.key, true);
    window.addEventListener('blur', this.cancel);
    return true;
  }

  private readonly move = (event: MouseEvent) => {
    const press = this.press;
    if (!press) return;
    this.pointer = { x: event.clientX, y: event.clientY };
    if (!this.dragging) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < behavior('dragThresholdPx')) return;
      this.start(press.img);
    }
    this.place();
    this.autoscroll();
  };

  private start(img: HTMLElement) {
    this.dragging = true;
    img.classList.add('is-dragging');
    this.view.dom.classList.add('md-image-dragging');
    this.marker = this.view.dom.appendChild(document.createElement('div'));
    this.marker.className = 'md-image-drop';
    this.ghost = document.body.appendChild(img.cloneNode() as HTMLElement);
    this.ghost.className = 'md-image-ghost';
  }

  /** Works out the drop for the pointer and draws the marker there. */
  private place() {
    const { view, press, marker, ghost } = this;
    if (!press || !marker || !ghost) return;
    const { x, y } = this.pointer;
    ghost.style.left = `${x}px`;
    ghost.style.top = `${y}px`;
    const pos = view.posAtCoords({ x, y }, false);
    const doc = view.state.doc;
    const host = view.dom.getBoundingClientRect();
    const content = view.contentDOM.getBoundingClientRect();
    if (press.block) {
      const line = doc.lineAt(pos);
      const box = view.lineBlockAt(line.from);
      const middle = view.documentTop + (box.top + box.bottom) / 2;
      const fm = frontmatterEnd(doc);
      const first = fm >= 0 ? doc.lineAt(fm).number + 1 : 1;
      const before = Math.max(first, y < middle ? line.number : line.number + 1);
      this.drop = moveLine(doc, doc.lineAt(press.span.from).number, before, view.state.lineBreak) ? { kind: 'line', before } : null;
      const edge = before <= doc.lines ? view.lineBlockAt(doc.line(before).from).top : view.lineBlockAt(doc.length).bottom;
      marker.className = 'md-image-drop md-image-drop--line';
      marker.style.left = `${content.left - host.left}px`;
      marker.style.width = `${content.width}px`;
      marker.style.top = `${view.documentTop + edge - host.top}px`;
      marker.style.height = '';
    } else {
      const at = pos > frontmatterEnd(doc) ? view.coordsAtPos(pos) : null;
      this.drop = moveInline(doc, press.span, pos) && at ? { kind: 'inline', pos } : null;
      marker.className = 'md-image-drop md-image-drop--caret';
      if (at) {
        marker.style.left = `${at.left - host.left}px`;
        marker.style.top = `${at.top - host.top}px`;
        marker.style.height = `${at.bottom - at.top}px`;
        marker.style.width = '';
      }
    }
    const top = marker.offsetTop;
    marker.hidden = !this.drop || top < 0 || top > host.height;
  }

  /** Scrolls while the pointer is near the top or bottom of the editor, as text selection does. */
  private autoscroll() {
    if (this.scrollFrame) return;
    const step = () => {
      this.scrollFrame = 0;
      if (!this.dragging) return;
      const box = this.view.scrollDOM.getBoundingClientRect();
      const zone = box.height / 10;
      const { y } = this.pointer;
      const by = y < box.top + zone ? -(box.top + zone - y) / 2 : y > box.bottom - zone ? (y - box.bottom + zone) / 2 : 0;
      if (!by) return;
      this.view.scrollDOM.scrollTop += by;
      this.place();
      this.scrollFrame = requestAnimationFrame(step);
    };
    this.scrollFrame = requestAnimationFrame(step);
  }

  private readonly up = (event: MouseEvent) => {
    const { press, dragging, drop, view } = this;
    this.finish();
    if (!press) return;
    if (!dragging) {
      // A plain click: put the caret where the click landed, which shows the image's source.
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? press.span.to;
      view.focus();
      view.dispatch({ selection: { anchor: pos }, userEvent: 'select.pointer' });
      return;
    }
    if (!drop) return;
    const doc = view.state.doc;
    const changes = drop.kind === 'line'
      ? moveLine(doc, doc.lineAt(press.span.from).number, drop.before, view.state.lineBreak)
      : moveInline(doc, press.span, drop.pos);
    if (changes) view.dispatch({ changes, userEvent: 'move.drop', scrollIntoView: false });
  };

  private readonly key = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !this.press) return;
    event.preventDefault();
    event.stopPropagation();
    this.finish();
  };

  private readonly cancel = () => this.finish();

  private finish() {
    window.removeEventListener('mousemove', this.move);
    window.removeEventListener('mouseup', this.up);
    window.removeEventListener('keydown', this.key, true);
    window.removeEventListener('blur', this.cancel);
    if (this.scrollFrame) cancelAnimationFrame(this.scrollFrame);
    this.scrollFrame = 0;
    this.press?.img.classList.remove('is-dragging');
    this.view.dom.classList.remove('md-image-dragging');
    this.marker?.remove();
    this.ghost?.remove();
    this.marker = this.ghost = null;
    this.press = null;
    this.dragging = false;
    this.drop = null;
  }

  destroy() {
    this.finish();
  }
}

export const imageDrag = ViewPlugin.fromClass(ImageDrag, {
  eventHandlers: {
    mousedown(event) {
      return this.down(event);
    },
  },
});
