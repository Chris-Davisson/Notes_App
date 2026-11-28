import type { BlockContent, DefinitionContent, Node, PhrasingContent } from 'mdast';

/** `[[value]]` or `![[value]]`, written by Obsidian and similar tools (VISION Clarification 7). */
export interface WikiLink extends Node {
  type: 'wikiLink';
  /** Everything between the brackets, e.g. `Note#Heading|Alias`. */
  value: string;
  embed: boolean;
}

/**
 * GitHub alert / Obsidian callout. Exists only between the editor schema and
 * the serializer; the parser always produces a plain blockquote.
 */
export interface Callout extends Node {
  type: 'callout';
  calloutType: string;
  fold: '' | '+' | '-';
  title: PhrasingContent[];
  /**
   * How the body follows the marker line: `continuation` (the first paragraph is the same mdast
   * paragraph as the marker), `tight` (next line, no blank line), or `blank`.
   */
  bodyJoin: CalloutBodyJoin;
  children: Array<BlockContent | DefinitionContent>;
}

export type CalloutBodyJoin = 'continuation' | 'tight' | 'blank';

declare module 'mdast' {
  interface PhrasingContentMap {
    wikiLink: WikiLink;
  }
  interface BlockContentMap {
    callout: Callout;
  }
  interface RootContentMap {
    wikiLink: WikiLink;
    callout: Callout;
  }
}
