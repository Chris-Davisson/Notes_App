import type { Node as PmNode } from 'prosemirror-model';
import type { LineEnding } from './paths';

/**
 * Block: md-bridge (shared). Markdown ↔ editor schema round trip, block-range
 * patching, and link extraction (VISION Clarifications 1 and 7).
 *
 * Every offset is a UTF-16 code-unit index into the decoded text with the BOM
 * already stripped (`TextFileContent.text`), never a byte offset.
 */
export interface SourceRange {
  start: number;
  end: number;
}

/** What `load` needs: the decoded text and its line endings, as `TextFileContent` carries them. */
export interface MdSource {
  text: string;
  eol: LineEnding;
}

/**
 * Opaque handle on the text a document was loaded from. Holds each top-level
 * block's source range. `save` returns a fresh session with ranges recomputed
 * from the saved text; a session is never mutated.
 */
export interface MdSession {
  readonly __brand: 'MdSession';
  readonly text: string;
  readonly eol: LineEnding;
  /** Source range of each top-level editor block, in document order. Frontmatter is not a block. */
  readonly blocks: readonly SourceRange[];
}

/** Frontmatter is held aside and written back byte-for-byte; it is not part of the editor document. */
export interface MdFrontmatter {
  format: 'yaml' | 'toml';
  /** Text between the fences. */
  value: string;
  range: SourceRange;
}

/** Reference definition, so the editor can resolve reference-style links and images for display. */
export interface MdDefinition {
  url: string;
  title: string | null;
}

export type MdRoundTrip =
  | { ok: true; /** Passed only by treating co-extensive inline marks as an unordered set. */ markOrderNormalized: boolean }
  | { ok: false; /** First differing node, as a path into the mdast. */ detail: string };

export interface MdLoadResult {
  session: MdSession;
  doc: PmNode;
  frontmatter: MdFrontmatter | null;
  /** Keyed by normalized identifier (mdast `identifier`). */
  definitions: Record<string, MdDefinition>;
  /** This file's own semantic gate. `ok: false` means the note opens in Raw view with a banner. */
  roundTrip: MdRoundTrip;
  links: MdLink[];
}

export type MdSaveResult =
  /** Document equals what was loaded: nothing to write. */
  | { mode: 'unchanged'; text: string; session: MdSession }
  /** Only the listed ranges of the old text were replaced. */
  | { mode: 'blocks'; text: string; session: MdSession; replaced: SourceRange[] }
  /** Whole-file re-serialization. The save path must show the diff before writing. */
  | { mode: 'wholeFile'; text: string; session: MdSession; reason: string };

export type MdLinkKind = 'link' | 'image' | 'definition' | 'wikiLink';

/** A relative link or `[[wikilink]]`, the input the Phase 2 reference index needs. */
export interface MdLink {
  kind: MdLinkKind;
  /** link, image, definition: the destination as parsed. wikiLink: the part before `#` or `|`. */
  target: string;
  /** The whole construct. */
  range: SourceRange;
  /** Just the destination text, for rewriting. Absent when it could not be located exactly. */
  targetRange?: SourceRange;
  /** wikiLink only. */
  heading?: string;
  alias?: string;
  embed?: boolean;
}

/**
 * `load` without its semantic gate, which runs only when `gate` is called
 * (Phase 4 decision 3: the note paints from the first parse; the gate follows
 * in the worker).
 */
export interface MdOpenResult extends Omit<MdLoadResult, 'roundTrip'> {
  gate(): MdRoundTrip;
}

/**
 * A `.txt` file in the rich editor (Phase 4 decision 7): one paragraph per
 * line, no marks, no other blocks. Opaque, like `MdSession`.
 */
export interface TextSession {
  readonly __brand: 'TextSession';
  readonly text: string;
}

export interface TextLoadResult {
  session: TextSession;
  doc: PmNode;
}

/** Untouched lines keep their bytes and line endings; only changed lines are rewritten. */
export interface TextSaveResult {
  mode: 'unchanged' | 'lines';
  text: string;
  session: TextSession;
}

export interface MdBridge {
  load(source: MdSource): MdLoadResult;
  open(source: MdSource): MdOpenResult;
  save(session: MdSession, doc: PmNode): MdSaveResult;
  /** `.txt` (Phase 4 decision 7), on `textSchema`. */
  loadText(text: string): TextLoadResult;
  saveText(session: TextSession, doc: PmNode): TextSaveResult;
  extractLinks(text: string): MdLink[];
}
