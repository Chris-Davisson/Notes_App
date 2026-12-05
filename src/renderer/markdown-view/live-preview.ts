import { syntaxTree } from '@codemirror/language';
import { type Extension, Facet, StateEffect, StateField } from '@codemirror/state';
import { type DecorationSet, EditorView, type PluginValue, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { frontmatterSpecs, type PreviewLinks, previewSpecs, toDecorations } from './preview';

/**
 * Block: markdown-view. The live preview as CodeMirror extensions: the
 * viewport's decorations from a view plugin, the frontmatter strip (a block
 * widget, which only a state field may provide) from a field, focus tracked
 * in state so both agree on it.
 */

const setFocused = StateEffect.define<boolean>();
/** Links resolve differently now (a file appeared or went): rebuild the decorations. */
export const refreshLinks = StateEffect.define<null>();

export const focusedField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFocused)) value = e.value;
    return value;
  },
});

const NO_LINKS: PreviewLinks = { link: () => 'none', wiki: () => 'broken', image: () => null };

export const previewLinks = Facet.define<PreviewLinks, PreviewLinks>({ combine: (values) => values[0] ?? NO_LINKS });

const frontmatterField = StateField.define<DecorationSet>({
  create: (state) => toDecorations(frontmatterSpecs(state, false)),
  update(deco, tr) {
    if (!tr.docChanged && !tr.selection && !tr.effects.some((e) => e.is(setFocused))) return deco;
    return toDecorations(frontmatterSpecs(tr.state, tr.state.field(focusedField)));
  },
  provide: (field) => EditorView.decorations.from(field),
});

class Preview implements PluginValue {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = build(view);
  }

  update(u: ViewUpdate) {
    const effects = u.transactions.some((t) => t.effects.some((e) => e.is(setFocused) || e.is(refreshLinks)));
    if (u.docChanged || u.viewportChanged || u.selectionSet || effects || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = build(u.view);
  }
}

function build(view: EditorView): DecorationSet {
  const { state } = view;
  return toDecorations(previewSpecs({ state, ranges: view.visibleRanges, focused: state.field(focusedField), links: state.facet(previewLinks) }));
}

export function livePreview(links: PreviewLinks): Extension {
  return [
    focusedField,
    previewLinks.of(links),
    EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing)),
    frontmatterField,
    ViewPlugin.fromClass(Preview, { decorations: (p) => p.decorations }),
  ];
}
