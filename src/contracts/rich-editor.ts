import type { MdDefinition, MdFrontmatter, MdRoundTrip } from './md-bridge';
import type { LineEnding, WsPath } from './paths';

/**
 * Block: rich-editor (renderer). ProseMirror over md-bridge's schema, with
 * md-bridge in a Web Worker (VISION Clarification 1, Phase 4 decisions 1–8).
 *
 * The rich note view (`view: 'rich'`) takes `ViewRendererProps`. Since
 * Phase 8 a board's note file card mounts the Markdown view instead
 * (Phase 8 decision 5); text cards keep `RichTextEditorProps`.
 */

/** A board text card's rich editor (Phase 4 decision 12). Not a buffer: the text lives in the board. */
export interface RichTextEditorProps {
  text: string;
  /** The board's path; the card's relative links and images resolve from its folder. */
  boardPath: WsPath;
  /** The card's Markdown after an edit, at the rich editor's save points. */
  onChange(text: string): void;
}

/** `.md` goes through md-bridge's Markdown session, `.txt` through its text session. */
export type RichDocKind = 'md' | 'txt';

/** `PmNode.toJSON()` output; rebuilt with `Node.fromJSON(editorSchema, …)`. */
export type DocJson = { [key: string]: unknown };

/** Replace the old document's top-level blocks [from, to) with `nodes`. */
export interface BlockSplice {
  from: number;
  to: number;
  nodes: DocJson[];
}

/** The document a view shows, and what it needs besides it. */
export interface WorkerDoc {
  doc: DocJson;
  frontmatter: MdFrontmatter | null;
  definitions: Record<string, MdDefinition>;
}

/**
 * Worker requests. `key` names one view's session: two views of one buffer
 * are two sessions, each on the buffer's text.
 */
export type WorkerRequest =
  | { id: number; op: 'open'; key: string; kind: RichDocKind; text: string; eol: LineEnding }
  /** The semantic gate of the session as last opened or synced. */
  | { id: number; op: 'gate'; key: string }
  | { id: number; op: 'save'; key: string; splice: BlockSplice }
  /** Adopt the whole-file save the last `save` returned (the user chose *Save anyway*). */
  | { id: number; op: 'accept'; key: string }
  /** New text for the session (another view's edit, an external reload). Answers with the new document and its gate. */
  | { id: number; op: 'sync'; key: string; text: string; eol: LineEnding }
  | { id: number; op: 'close'; key: string }
  /** Markdown pasted as plain text, as a document to insert (no session). */
  | { id: number; op: 'parse'; text: string };

export type WorkerSave =
  | { mode: 'unchanged' | 'blocks'; text: string }
  /** Not adopted until `accept`; the next `save` patches against the previous text again. */
  | { mode: 'wholeFile'; text: string; reason: string };

export type WorkerResponse =
  | ({ id: number; ok: true; op: 'open' } & WorkerDoc)
  | ({ id: number; ok: true; op: 'sync'; roundTrip: MdRoundTrip } & WorkerDoc)
  | { id: number; ok: true; op: 'gate'; roundTrip: MdRoundTrip }
  | { id: number; ok: true; op: 'save'; save: WorkerSave }
  | { id: number; ok: true; op: 'accept' | 'close' }
  | { id: number; ok: true; op: 'parse'; doc: DocJson }
  | { id: number; ok: false; error: string };
