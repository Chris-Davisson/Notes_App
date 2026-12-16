import { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { WidgetType } from '@codemirror/view';
import { iconElement, type IconName } from '../styles/Icon';
import { addProp, parseProps, type Prop, type PropKind, removeProp, renameProp, setItems, setValue } from './properties';
import { frontmatterEnd } from './syntax';

/**
 * Block: markdown-view. The Properties form shown in place of a note's
 * frontmatter: one row per property with a field that suits its value (text,
 * number, checkbox, date, date and time, a list of chips), plus Add Property.
 * Every change is a plain text edit of just that property's lines, so it is
 * undoable and the file stays ordinary YAML. "Edit as text" (or moving the
 * caret into it) shows the source lines instead.
 *
 * The DOM is built by hand: CodeMirror owns this widget, and a change the form
 * made itself does not rebuild it, so the field being typed in keeps focus.
 */

const KIND_ICON: Record<PropKind, IconName> = {
  text: 'type',
  number: 'hash',
  checkbox: 'makeTask',
  date: 'calendar',
  datetime: 'calendar',
  list: 'bullet',
  complex: 'code',
};

const KIND_LABEL: Record<PropKind, string> = {
  text: 'Text',
  number: 'Number',
  checkbox: 'Checkbox',
  date: 'Date',
  datetime: 'Date & time',
  list: 'List',
  complex: 'Other',
};

const ADDABLE: readonly PropKind[] = ['text', 'list', 'number', 'checkbox', 'date', 'datetime'];

/** The DOM's own record of the frontmatter it shows. */
interface FormDom extends HTMLElement {
  shown?: string;
}

/** The frontmatter's inner lines in the current document, or null when it has none. */
function innerLines(view: EditorView): string[] | null {
  const { doc } = view.state;
  const end = frontmatterEnd(doc);
  if (end < 0) return null;
  const last = doc.lineAt(end).number;
  const out: string[] = [];
  for (let n = 2; n < last; n++) out.push(doc.line(n).text);
  return out;
}

/** Replaces the frontmatter's inner lines as one edit. */
function writeLines(view: EditorView, dom: FormDom, lines: string[]): void {
  const { doc } = view.state;
  const end = frontmatterEnd(doc);
  if (end < 0) return;
  const from = doc.line(2).from;
  const to = doc.lineAt(end).from;
  const insert = lines.length ? `${lines.join('\n')}\n` : '';
  if (doc.sliceString(from, to) === insert) return;
  // The form already shows this; the widget that follows the edit keeps this DOM as it is.
  dom.shown = lines.join('\n');
  view.dispatch({ changes: { from, to, insert: Text.of(insert.split('\n')) }, userEvent: 'input.properties' });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Shows the frontmatter's source lines (the caret on its first line). */
function editAsText(view: EditorView): void {
  // Focus first: focusing reads the DOM selection, which a click left beside this widget.
  view.focus();
  const { doc } = view.state;
  view.dispatch({ selection: { anchor: doc.lines >= 2 ? doc.line(2).from : 0 }, scrollIntoView: true });
}

function render(dom: FormDom, view: EditorView, source: string, focus?: string): void {
  const readOnly = view.state.readOnly;
  const lines = source === '' ? [] : source.split('\n');
  const props = parseProps(lines);
  dom.shown = source;
  dom.replaceChildren();

  const head = el('div', 'md-props__head');
  const toggle = el('button', 'md-props__title');
  toggle.type = 'button';
  toggle.append(iconElement('down'), 'Properties');
  toggle.setAttribute('aria-expanded', String(!dom.classList.contains('is-folded')));
  toggle.addEventListener('click', () => {
    dom.classList.toggle('is-folded');
    toggle.setAttribute('aria-expanded', String(!dom.classList.contains('is-folded')));
  });
  const count = el('span', 'md-props__count', props.length ? String(props.length) : '');
  const source_ = el('button', 'md-props__source');
  source_.type = 'button';
  source_.title = 'Edit as text';
  source_.setAttribute('aria-label', 'Edit properties as text');
  source_.append(iconElement('code'));
  source_.addEventListener('mousedown', (e) => e.preventDefault());
  source_.addEventListener('click', () => editAsText(view));
  head.append(toggle, count, source_);
  dom.append(head);

  const body = el('div', 'md-props__rows');
  dom.append(body);

  /** The property at `index` in the document as it is now, if it is still the one this row shows. */
  const current = (index: number, key: string): { lines: string[]; prop: Prop } | null => {
    const now = innerLines(view);
    const prop = now && parseProps(now)[index];
    if (!now || !prop || prop.key !== key) {
      render(dom, view, now?.join('\n') ?? '');
      return null;
    }
    return { lines: now, prop };
  };
  const commit = (index: number, key: string, edit: (lines: string[], prop: Prop) => string[], rebuild?: string) => {
    const cur = current(index, key);
    if (!cur) return;
    const next = edit(cur.lines, cur.prop);
    writeLines(view, dom, next);
    if (rebuild !== undefined) render(dom, view, next.join('\n'), rebuild);
  };

  props.forEach((prop, index) => {
    const row = el('div', `md-props__row md-props__row--${prop.kind}`);
    row.dataset.key = prop.key;
    const icon = el('span', 'md-props__icon');
    icon.title = KIND_LABEL[prop.kind];
    icon.append(iconElement(KIND_ICON[prop.kind]));

    const key = el('input', 'md-props__key');
    key.value = prop.key;
    key.spellcheck = false;
    key.disabled = readOnly;
    key.setAttribute('aria-label', 'Property name');
    key.dataset.focus = `${index}:key`;
    key.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') key.blur();
      if (e.key === 'Escape') {
        key.value = prop.key;
        key.blur();
      }
    });
    key.addEventListener('change', () => {
      const name = key.value.trim();
      const taken = parseProps(innerLines(view) ?? []).some((p, i) => i !== index && p.key === name);
      if (!name || taken) {
        key.value = prop.key;
        return;
      }
      commit(index, prop.key, (l, p) => renameProp(l, p, name), `${index}:value`);
    });

    const value = el('div', 'md-props__value');
    value.append(valueField(prop, index, readOnly, view, commit));

    const remove = el('button', 'md-props__remove');
    remove.type = 'button';
    remove.title = 'Remove property';
    remove.setAttribute('aria-label', `Remove ${prop.key}`);
    remove.append(iconElement('close'));
    remove.disabled = readOnly;
    remove.addEventListener('click', () => commit(index, prop.key, removeProp, ''));

    row.append(icon, key, value, remove);
    body.append(row);
  });

  if (!readOnly) {
    const add = el('button', 'md-props__add');
    add.type = 'button';
    add.dataset.testid = 'md-props-add';
    add.append(iconElement('add'), 'Add property');
    add.addEventListener('click', () => {
      add.hidden = true;
      body.append(draftRow(dom, view, () => {
        add.hidden = false;
      }));
    });
    dom.append(add);
  }

  if (focus) {
    const target = dom.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`);
    target?.focus();
  }
}

type Commit = (index: number, key: string, edit: (lines: string[], prop: Prop) => string[], rebuild?: string) => void;

function valueField(prop: Prop, index: number, readOnly: boolean, view: EditorView, commit: Commit): HTMLElement {
  const focusId = `${index}:value`;
  if (prop.kind === 'checkbox') {
    const box = el('input', 'md-props__check');
    box.type = 'checkbox';
    box.checked = prop.value.toLowerCase() === 'true';
    box.disabled = readOnly;
    box.dataset.focus = focusId;
    box.setAttribute('aria-label', prop.key);
    box.addEventListener('change', () => commit(index, prop.key, (l, p) => setValue(l, p, box.checked ? 'true' : 'false')));
    return box;
  }
  if (prop.kind === 'list') return chips(prop, index, readOnly, commit);
  if (prop.kind === 'complex') {
    const raw = el('button', 'md-props__complex', prop.value || '…');
    raw.type = 'button';
    raw.title = 'Edit as text';
    raw.addEventListener('mousedown', (e) => e.preventDefault());
    raw.addEventListener('click', () => editAsText(view));
    return raw;
  }
  const input = el('input', 'md-props__input');
  input.setAttribute('aria-label', prop.key);
  input.dataset.focus = focusId;
  input.disabled = readOnly;
  input.spellcheck = prop.kind === 'text';
  // A date field shows the calendar; datetime keeps the author's ` ` or `T`.
  const spaced = prop.kind === 'datetime' && prop.value.includes(' ');
  if (prop.kind === 'date') input.type = 'date';
  else if (prop.kind === 'datetime') input.type = 'datetime-local';
  else if (prop.kind === 'number') input.inputMode = 'decimal';
  input.value = prop.kind === 'datetime' ? prop.value.replace(' ', 'T') : prop.value;
  input.placeholder = prop.kind === 'text' ? 'Empty' : '';
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') {
      input.value = prop.kind === 'datetime' ? prop.value.replace(' ', 'T') : prop.value;
      input.blur();
    }
  });
  input.addEventListener('change', () => {
    const v = prop.kind === 'datetime' && spaced ? input.value.replace('T', ' ') : input.value;
    commit(index, prop.key, (l, p) => setValue(l, p, prop.kind === 'number' ? v.trim() : v));
  });
  return input;
}

function chips(prop: Prop, index: number, readOnly: boolean, commit: Commit): HTMLElement {
  const box = el('div', 'md-props__chips');
  const focusId = `${index}:value`;
  const write = (items: string[]) => commit(index, prop.key, (l, p) => setItems(l, p, items), focusId);
  prop.items.forEach((item, i) => {
    const chip = el('span', 'md-props__chip');
    chip.append(el('span', 'md-props__chip-text', item));
    if (!readOnly) {
      const x = el('button', 'md-props__chip-remove');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${item}`);
      x.append(iconElement('close'));
      x.addEventListener('click', () => write(prop.items.filter((_, j) => j !== i)));
      chip.append(x);
    }
    box.append(chip);
  });
  if (!readOnly) {
    const input = el('input', 'md-props__chip-input');
    input.placeholder = prop.items.length ? '' : 'Add…';
    input.setAttribute('aria-label', `Add to ${prop.key}`);
    input.dataset.focus = focusId;
    const take = () => {
      const added = input.value.split(',').map((s) => s.trim()).filter(Boolean);
      if (added.length) write([...prop.items, ...added.filter((a) => !prop.items.includes(a))]);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || (e.key === ',' && !e.isComposing)) {
        e.preventDefault();
        take();
      } else if (e.key === 'Backspace' && input.value === '' && prop.items.length) {
        e.preventDefault();
        write(prop.items.slice(0, -1));
      } else if (e.key === 'Escape') {
        input.value = '';
        input.blur();
      }
    });
    input.addEventListener('blur', () => {
      if (input.value.trim()) take();
    });
    box.addEventListener('mousedown', (e) => {
      if (e.target === box) {
        e.preventDefault();
        input.focus();
      }
    });
    box.append(input);
  }
  return box;
}

/** A new property being named: Enter adds it, Escape or leaving it empty cancels. */
function draftRow(dom: FormDom, view: EditorView, done: () => void): HTMLElement {
  const row = el('div', 'md-props__row md-props__row--draft');
  const kind = el('select', 'md-props__kind');
  kind.setAttribute('aria-label', 'Property type');
  for (const k of ADDABLE) {
    const o = el('option', '', KIND_LABEL[k]);
    o.value = k;
    kind.append(o);
  }
  const key = el('input', 'md-props__key');
  key.placeholder = 'Name';
  key.spellcheck = false;
  key.dataset.testid = 'md-props-new-key';
  key.setAttribute('aria-label', 'New property name');
  let finished = false;
  const cancel = () => {
    if (finished) return;
    finished = true;
    row.remove();
    done();
  };
  const create = () => {
    const name = key.value.trim();
    const lines = innerLines(view);
    if (!name || !lines) return cancel();
    if (parseProps(lines).some((p) => p.key === name)) {
      key.setCustomValidity('A property with this name exists');
      key.reportValidity();
      return;
    }
    finished = true;
    const next = addProp(lines, name, kind.value as PropKind);
    writeLines(view, dom, next);
    render(dom, view, next.join('\n'), `${parseProps(next).findIndex((p) => p.key === name)}:value`);
  };
  key.addEventListener('input', () => key.setCustomValidity(''));
  key.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      create();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
      view.focus();
    }
  });
  // Leaving the row (not to its type menu) adds the property, or drops an unnamed one.
  row.addEventListener('focusout', (e) => {
    if (row.contains(e.relatedTarget as Node | null)) return;
    if (key.value.trim()) create();
    else cancel();
  });
  row.append(kind, key);
  queueMicrotask(() => key.focus());
  return row;
}

export class PropertiesWidget extends WidgetType {
  constructor(readonly source: string, readonly readOnly: boolean) {
    super();
  }

  eq(other: PropertiesWidget) {
    return other.source === this.source && other.readOnly === this.readOnly;
  }

  toDOM(view: EditorView) {
    const dom: FormDom = document.createElement('div');
    dom.className = 'md-props';
    dom.dataset.testid = 'md-frontmatter';
    dom.setAttribute('role', 'group');
    dom.setAttribute('aria-label', 'Properties');
    dom.classList.toggle('is-readonly', this.readOnly);
    render(dom, view, this.source);
    return dom;
  }

  updateDOM(dom: HTMLElement, view: EditorView) {
    const form = dom as FormDom;
    // The form's own edit: it already shows this, and rebuilding would take focus from the field.
    if (form.shown === this.source && !form.classList.contains('is-readonly') === !this.readOnly) return true;
    const focused = form.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focus : undefined;
    form.classList.toggle('is-readonly', this.readOnly);
    render(form, view, this.source, focused);
    return true;
  }

  ignoreEvent() {
    return true;
  }
}

/** Palette: Properties: Add Property. Adds frontmatter when the note has none, then opens a new row. */
export function addPropertyCommand(view: EditorView): boolean {
  if (view.state.readOnly) return false;
  if (frontmatterEnd(view.state.doc) < 0) {
    view.dispatch({ changes: { from: 0, insert: Text.of(['---', '---', '']) }, selection: { anchor: 8 }, userEvent: 'input.properties' });
  }
  requestAnimationFrame(() => {
    view.contentDOM.blur();
    view.dom.querySelector<HTMLButtonElement>('.md-props__add')?.click();
  });
  return true;
}
