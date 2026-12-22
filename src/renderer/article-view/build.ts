import type { WsPath } from '../../contracts/paths';
import { prepareNote } from './prepare';

export interface Section {
  depth: number;
  text: string;
}

export type BuiltArticle = ReturnType<typeof buildArticle>;

/** Keep Markdown excerpts for article tasks. The page renders the original tree. */
export function buildArticle(text: string, path: WsPath) {
  const prepared = prepareNote(text, path);
  const { root, body, start } = prepared;
  const split = body.find(b => b.node.type === 'heading')?.node.position?.start.offset ?? text.length;
  const definitions = root.children
    .filter(n => n.type === 'definition')
    .map(n => text.slice(n.position!.start.offset, n.position!.end.offset))
    .join('\n');
  const withDefs = (s: string) => (definitions && s.trim() ? `${s}\n\n${definitions}\n` : s);
  return {
    ...prepared, split, sections: prepared.sections.map(({ text, depth }) => ({ text, depth })),
    lead: withDefs(text.slice(start, split)), rest: withDefs(text.slice(split)),
  };
}
