import type { Node as PmNode } from 'prosemirror-model';
import type { EditorView, NodeView, NodeViewConstructor } from 'prosemirror-view';
import { imageUrl, isImagePath, type RichContext, resolveWiki } from './context';

/**
 * Block: rich-editor. Node views for what needs more than `toDOM`: checklist
 * items with a live checkbox, images through `canvas-file://`, and wikilinks
 * shown resolved, ambiguous or broken (VISION Clarification 7).
 */

function listItemView(node: PmNode, view: EditorView, getPos: () => number | undefined): NodeView {
  const li = document.createElement('li');
  if (node.attrs.checked === null) return { dom: li, contentDOM: li };

  li.className = 'rich-task';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'rich-task__box';
  box.contentEditable = 'false';
  const body = document.createElement('div');
  body.className = 'rich-task__body';
  li.append(box, body);
  let current = node;
  const show = (n: PmNode) => {
    box.checked = n.attrs.checked === true;
    li.dataset.checked = String(n.attrs.checked);
  };
  show(node);
  box.addEventListener('mousedown', (e) => e.preventDefault());
  box.addEventListener('click', (e) => {
    e.preventDefault();
    const pos = getPos();
    if (pos === undefined || !view.editable) return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, null, { ...current.attrs, checked: !current.attrs.checked }));
  });
  return {
    dom: li,
    contentDOM: body,
    update(next) {
      if (next.type !== current.type || next.attrs.checked === null) return false;
      current = next;
      show(next);
      return true;
    },
    stopEvent: (e) => e.target === box,
    ignoreMutation: (m) => m.target === box || m.target === li,
  };
}

function imageView(ctx: RichContext) {
  return (node: PmNode): NodeView => {
    const dom = document.createElement('span');
    dom.className = 'rich-image';
    let current: PmNode | null = null;
    const render = (n: PmNode) => {
      current = n;
      const ref = n.attrs.ref as { identifier: string } | null;
      const src = (n.attrs.src as string | null) ?? (ref ? ctx.definitions()[ref.identifier]?.url : undefined) ?? '';
      const url = imageUrl(ctx, src);
      dom.replaceChildren();
      if (url) {
        const img = document.createElement('img');
        img.src = url;
        img.alt = (n.attrs.alt as string | null) ?? '';
        if (n.attrs.title) img.title = n.attrs.title as string;
        img.loading = 'lazy';
        img.draggable = false;
        dom.append(img);
        dom.classList.remove('is-missing');
      } else {
        dom.textContent = (n.attrs.alt as string | null) || src || 'image';
        dom.title = src;
        dom.classList.add('is-missing');
      }
    };
    render(node);
    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        if (current && next.attrs === current.attrs) return true;
        render(next);
        return true;
      },
    };
  };
}

export function wikiLabel(value: string): string {
  const bar = value.indexOf('|');
  return bar >= 0 ? value.slice(bar + 1) : value;
}

function wikiView(ctx: RichContext) {
  return (node: PmNode): NodeView => {
    const dom = document.createElement('span');
    const render = (n: PmNode) => {
      const value = n.attrs.value as string;
      const r = resolveWiki(ctx.files, value);
      dom.className = `rich-wikilink is-${r.status}`;
      dom.dataset.wiki = value;
      if (r.status === 'resolved') dom.dataset.path = r.path;
      else delete dom.dataset.path;
      dom.replaceChildren();
      if (n.attrs.embed && r.status === 'resolved' && isImagePath(r.path)) {
        const stat = ctx.files.stat(r.path);
        const img = document.createElement('img');
        img.src = imageUrl(ctx, `/${r.path}`) ?? '';
        img.alt = wikiLabel(value);
        img.loading = 'lazy';
        if (stat) dom.append(img);
        dom.classList.add('rich-image');
        return;
      }
      dom.textContent = wikiLabel(value);
      dom.title = r.status === 'resolved' ? r.path : r.status === 'ambiguous' ? `Ambiguous: ${r.paths.join(', ')}` : `No file named ${value}`;
    };
    render(node);
    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        render(next);
        return true;
      },
    };
  };
}

export function nodeViews(ctx: RichContext): Record<string, NodeViewConstructor> {
  return { listItem: listItemView, image: imageView(ctx), wikiLink: wikiView(ctx) };
}
