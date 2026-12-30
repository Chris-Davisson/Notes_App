import { invertedEffects, isolateHistory } from '@codemirror/commands';
import { StateEffect, StateField, Text, type EditorState } from '@codemirror/state';

const breaks = (text: string) => text.match(/\r\n?|\n/g) ?? [];
const restore = StateEffect.define<string[]>();
const incoming = StateEffect.define<string[]>();

// CodeMirror offsets count every line ending as one character. Track the original
// separators alongside its text, including the ones deleted by a history event.
const endings = StateField.define<string[]>({
  create: (state) => breaks(state.doc.toString()),
  update(value, tr) {
    if (!tr.docChanged) return value;
    const saved = tr.effects.filter((e) => e.is(restore)).at(-1);
    if (saved) return saved.value;
    const pasted = tr.effects.find((e) => e.is(incoming));
    const next: string[] = [];
    let cursor = 0;
    tr.changes.iterChanges((from, to, _a, _b, text) => {
      const at = tr.startState.doc.lineAt(from).number - 1;
      for (; cursor < at; cursor++) next.push(value[cursor]!);
      cursor = tr.startState.doc.lineAt(to).number - 1;
      for (let i = 0; i < text.lines - 1; i++) next.push(pasted?.value[i] ?? value[at] ?? value.at(-1) ?? '\n');
    });
    const result = next.concat(value.slice(cursor));
    return result.length === value.length && result.every((v, i) => v === value[i]) ? value : result;
  },
});

export function exactText(raw: string) {
  return [
    endings.init(() => breaks(raw)),
    invertedEffects.of((tr) =>
      tr.docChanged && tr.state.field(endings) !== tr.startState.field(endings) ? [restore.of(tr.startState.field(endings))] : [],
    ),
  ];
}
export function source(state: EditorState, from = 0, to = state.doc.length) {
  let index = state.doc.lineAt(from).number - 1;
  const separators = state.field(endings);
  return state.doc.sliceString(from, to).replace(/\n/g, () => separators[index++]!);
}
export function insertExact(state: EditorState, raw: string, all = false) {
  const { from, to } = all ? { from: 0, to: state.doc.length } : state.selection.main;
  const insert = Text.of(raw.split(/\r\n?|\n/));
  return {
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    effects: incoming.of(breaks(raw)),
    annotations: isolateHistory.of('full'),
    userEvent: all ? 'input.restore' : 'input.paste',
    scrollIntoView: true,
  };
}
