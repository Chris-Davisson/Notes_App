import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { WsPath } from '../../contracts/paths';
import { linkText } from '../../shared/references/resolve';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { fuzzyScore } from '../command-palette/registry';
import type { RichContext } from './context';

/**
 * Block: rich-editor. `[[` input (Phase 4 decision 11): typing `[[` opens a
 * fuzzy list of the workspace's files, each shown with its folder, the
 * surface's own folder first. Choosing one writes a standard relative link
 * (`[name](./relative/path.md)`, VISION Clarification 7), never a wikilink.
 */
const MAX_SHOWN = 8;
const TRIGGER = /\[\[([^\]\n]*)$/;

interface Query {
  from: number;
  to: number;
  text: string;
}

export const wikiInputKey = new PluginKey<Query | null>('wikiInput');

function queryAt(state: EditorState): Query | null {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
  const m = TRIGGER.exec(before);
  return m ? { from: $from.pos - m[0].length, to: $from.pos, text: m[1]! } : null;
}

export interface Candidate {
  path: WsPath;
  name: string;
  folder: string;
}

/** Ranked targets for a query: fuzzy score, then the surface's own folder, then shorter paths. */
export function candidates(files: readonly WsPath[], basePath: WsPath, query: string): Candidate[] {
  const home = wsDirname(basePath);
  const scored: { c: Candidate; score: number }[] = [];
  for (const path of files) {
    if (path === basePath) continue;
    const score = fuzzyScore(query, path);
    if (score === null) continue;
    const folder = wsDirname(path);
    scored.push({ c: { path, name: wsBasename(path), folder }, score: score + (folder === home ? 1 : 0) });
  }
  scored.sort((a, b) => b.score - a.score || a.c.path.length - b.c.path.length || a.c.path.localeCompare(b.c.path));
  return scored.slice(0, MAX_SHOWN).map((s) => s.c);
}

/** The link a choice writes: label is the file name without `.md`, destination relative to the surface's folder. */
export function linkFor(basePath: WsPath, target: WsPath): { label: string; href: string } {
  return { label: wsBasename(target).replace(/\.md$/i, ''), href: linkText(basePath, target, './', false) };
}

class Popup {
  private readonly el: HTMLDivElement;
  private items: Candidate[] = [];
  private index = 0;
  private query: Query | null = null;

  constructor(
    private readonly view: EditorView,
    private readonly ctx: RichContext,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'rich-wiki-popup';
    this.el.setAttribute('role', 'listbox');
    this.el.hidden = true;
    this.el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const li = (e.target as HTMLElement).closest('[data-index]');
      if (li) this.choose(Number((li as HTMLElement).dataset.index));
    });
    (view.dom.parentElement ?? document.body).append(this.el);
  }

  update(view: EditorView) {
    const q = wikiInputKey.getState(view.state) ?? null;
    if (!q || !view.editable) return this.hide();
    if (!this.query || q.text !== this.query.text || this.el.hidden) {
      this.items = candidates(this.ctx.files.files(), this.ctx.basePath, q.text);
      this.index = 0;
    }
    this.query = q;
    this.render();
    const host = this.el.offsetParent ?? this.el.parentElement;
    const box = host?.getBoundingClientRect();
    const at = view.coordsAtPos(q.from);
    if (box) {
      this.el.style.left = `${at.left - box.left}px`;
      this.el.style.top = `${at.bottom - box.top + (host?.scrollTop ?? 0)}px`;
    }
  }

  private render() {
    this.el.hidden = false;
    this.el.replaceChildren(
      ...(this.items.length
        ? this.items.map((c, i) => {
            const li = document.createElement('div');
            li.className = `rich-wiki-popup__item${i === this.index ? ' is-active' : ''}`;
            li.dataset.index = String(i);
            li.setAttribute('role', 'option');
            const name = document.createElement('span');
            name.className = 'rich-wiki-popup__name';
            name.textContent = c.name;
            const folder = document.createElement('span');
            folder.className = 'rich-wiki-popup__folder';
            folder.textContent = c.folder || '/';
            li.append(name, folder);
            return li;
          })
        : [Object.assign(document.createElement('div'), { className: 'rich-wiki-popup__empty', textContent: 'No matching file' })]),
    );
  }

  hide() {
    this.el.hidden = true;
    this.query = null;
  }

  isOpen() {
    return !this.el.hidden;
  }

  move(by: number) {
    if (!this.items.length) return;
    this.index = (this.index + by + this.items.length) % this.items.length;
    this.render();
  }

  choose(i = this.index) {
    const c = this.items[i];
    const q = this.query;
    if (!c || !q) return;
    const { schema } = this.view.state;
    const { label, href } = linkFor(this.ctx.basePath, c.path);
    const mark = schema.marks.link!.create({ href });
    // The link mark is not inclusive, so typing on after it is plain text; no space is added (a trailing one would be escaped on save).
    this.view.dispatch(this.view.state.tr.replaceWith(q.from, q.to, schema.text(label, [mark])).removeStoredMark(schema.marks.link!));
    this.hide();
  }

  /** Esc closes the list and leaves `[[` as typed. */
  dismiss() {
    this.hide();
    this.dismissedAt = this.view.state.selection.from;
  }

  dismissedAt = -1;

  destroy() {
    this.el.remove();
  }
}

export function wikiInput(ctx: RichContext): Plugin {
  let popup: Popup | null = null;
  return new Plugin<Query | null>({
    key: wikiInputKey,
    state: {
      init: () => null,
      apply: (_tr, _old, _prev, state) => queryAt(state),
    },
    view(view) {
      popup = new Popup(view, ctx);
      return {
        update: (v) => {
          const q = wikiInputKey.getState(v.state);
          if (q && popup && popup.dismissedAt >= q.from && popup.dismissedAt <= q.to) return popup.hide();
          if (popup) popup.dismissedAt = -1;
          popup?.update(v);
        },
        destroy: () => {
          popup?.destroy();
          popup = null;
        },
      };
    },
    props: {
      handleKeyDown(_view, event) {
        if (!popup?.isOpen()) return false;
        switch (event.key) {
          case 'ArrowDown':
            popup.move(1);
            return true;
          case 'ArrowUp':
            popup.move(-1);
            return true;
          case 'Enter':
          case 'Tab':
            popup.choose();
            return true;
          case 'Escape':
            popup.dismiss();
            return true;
          default:
            return false;
        }
      },
    },
  });
}
