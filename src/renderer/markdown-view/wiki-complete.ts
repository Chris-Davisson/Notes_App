import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import type { WsPath } from '../../contracts/paths';
import { candidates, linkFor } from '../rich-editor/link-candidates';

/**
 * Block: markdown-view. `[[` completion (Phase 8 decision 7): typing `[[`
 * lists the workspace's files, ranked as the rich editor ranks them, and a
 * choice writes a standard relative link (VISION Clarification 7), never a
 * wikilink. Esc leaves `[[` as typed. Not offered inside code.
 */
const TRIGGER = /\[\[[^\]\n]*$/;
const CODE = /^(?:InlineCode|FencedCode|CodeBlock|CodeText|HTMLBlock)$/;

export interface WikiSource {
  basePath: WsPath;
  files(): readonly WsPath[];
}

export function wikiOptions(source: WikiSource, query: string): Completion[] {
  return candidates(source.files(), source.basePath, query).map((c) => {
    const { label, href } = linkFor(source.basePath, c.path);
    return {
      label: c.name,
      detail: c.folder || '/',
      apply: `[${label.replace(/[[\]]/g, '\\$&')}](${href})`,
    };
  });
}

export function wikiCompletionSource(source: WikiSource) {
  return (cx: CompletionContext): CompletionResult | null => {
    const m = cx.matchBefore(TRIGGER);
    if (!m) return null;
    for (let node: { name: string; parent: unknown } | null = syntaxTree(cx.state).resolveInner(cx.pos, -1); node; node = node.parent as typeof node) {
      if (CODE.test(node.name)) return null;
    }
    return { from: m.from, to: cx.pos, options: wikiOptions(source, m.text.slice(2)), filter: false };
  };
}

export function wikiCompletion(source: WikiSource): Extension {
  return autocompletion({ override: [wikiCompletionSource(source)], icons: false, activateOnTyping: true, closeOnBlur: true });
}
