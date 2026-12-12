import type { MdDefinition, MdFrontmatter, MdRoundTrip } from './md-bridge';
import type { LineEnding, WsPath } from './paths';

/**
 * Block: rich-editor (renderer). ProseMirror over `md-bridge`'s schema, with
 * `md-bridge` in a Web Worker (`docs/VISION.md` Clarification 1).
 *
 * The rich note view (`view: 'rich'`) takes `ViewRendererProps` (used for `.docx`
 * and `.rtf` via `rich-docs`); board note file cards mount `markdown-view`,
 * while board inline text cards use `RichTextEditorProps`.
 */

/** A board inline text card's rich editor. Not a buffer: the text lives in the board. */
export interface RichTextEditorProps {
  text: string;
  /** The board's path; the card's relative links and images resolve from its folder. */
  boardPath: WsPath;
  /** The card's Markdown after an edit, at the rich editor's save points. */
  onChange(text: string): void;
  /** Optional viewport click coordinates to place the initial caret inside the editor once mounted. */
  initialCoords?: { left: number; top: number };
  /** Fired when the editor loses focus, after flushing pending edits. */
  onBlur?(): void;
  /** When true, grows vertically to fit content (OneNote page columns) rather than scrolling inside a fixed box. */
  autoHeight?: boolean;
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
