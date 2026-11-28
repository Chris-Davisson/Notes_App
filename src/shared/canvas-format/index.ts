import type { CanvasData, CanvasEdge, CanvasNode } from '../../contracts/canvas';
import type { SourceRange } from '../../contracts/md-bridge';

/**
 * JSON Canvas 1.0 parse and serialize (VISION Clarification 5). Not a block: a
 * shared utility for reference-index (main) and canvas-document (renderer).
 *
 * The parser tracks where each file node's `file` string sits, so a link
 * rewrite replaces those characters only and leaves every other byte alone.
 * A whole-file save keeps the file's indentation, line endings, final newline,
 * key order, and every field this app does not model.
 */
export interface CanvasFormat {
  /** One level of indentation; '' for a single-line (minified) file. */
  indent: string;
  eol: '\n' | '\r\n';
  finalNewline: boolean;
}

export interface CanvasFileRef {
  nodeId: string;
  file: string;
  /** The JSON string token, quotes included, as UTF-16 offsets. */
  range: SourceRange;
}

export interface ParsedCanvas {
  /** The file's top-level object, every field kept, in file order. */
  root: Record<string, unknown>;
  /** Valid nodes and edges: the same objects as in `root`, so editing one edits `root`. */
  data: CanvasData;
  format: CanvasFormat;
  fileRefs: CanvasFileRef[];
}

export type CanvasParseResult = { ok: true; canvas: ParsedCanvas } | { ok: false; error: string };

export const DEFAULT_CANVAS_FORMAT: CanvasFormat = { indent: '\t', eol: '\n', finalNewline: true };

/**
 * `fileRefs: false` skips locating file-node strings and parses with the
 * built-in JSON parser, which is much faster on a large board (canvas-document).
 */
export function parseCanvas(text: string, options: { fileRefs?: boolean } = {}): CanvasParseResult {
  const fileTokens = new Map<number, SourceRange>();
  const locate = options.fileRefs !== false;
  let root: unknown;
  try {
    root = locate
      ? new JsonReader(text, (path, range) => {
          // nodes[i].file
          if (path.length === 3 && path[0] === 'nodes' && path[2] === 'file' && typeof path[1] === 'number') fileTokens.set(path[1], range);
        }).document()
      : (JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (!isRecord(root)) return { ok: false, error: 'A canvas file must hold a JSON object' };
  for (const key of ['nodes', 'edges'] as const) {
    if (root[key] !== undefined && !Array.isArray(root[key])) return { ok: false, error: `"${key}" must be a list` };
  }
  const rawNodes = Array.isArray(root.nodes) ? (root.nodes as unknown[]) : [];
  const rawEdges = Array.isArray(root.edges) ? (root.edges as unknown[]) : [];
  const nodes = rawNodes.filter(isNode);
  const edges = rawEdges.filter(isEdge);
  const fileRefs: CanvasFileRef[] = [];
  rawNodes.forEach((node, i) => {
    const range = fileTokens.get(i);
    if (range && isNode(node) && node.type === 'file') fileRefs.push({ nodeId: node.id, file: node.file, range });
  });
  return { ok: true, canvas: { root, data: { nodes, edges }, format: detectFormat(text), fileRefs } };
}

export function serializeCanvas(root: unknown, format: CanvasFormat): string {
  const body = JSON.stringify(root, null, format.indent || undefined);
  const lines = format.eol === '\n' ? body : body.replace(/\n/g, '\r\n');
  return lines + (format.finalNewline ? format.eol : '');
}

export function detectFormat(text: string): CanvasFormat {
  const indent = /\n([ \t]+)\S/.exec(text)?.[1] ?? '';
  return { indent, eol: text.includes('\r\n') ? '\r\n' : '\n', finalNewline: /\n$/.test(text) };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

export function isNode(v: unknown): v is CanvasNode {
  if (!isRecord(v) || !isStr(v.id) || !isNum(v.x) || !isNum(v.y) || !isNum(v.width) || !isNum(v.height)) return false;
  switch (v.type) {
    case 'text':
      return isStr(v.text);
    case 'file':
      return isStr(v.file);
    case 'link':
      return isStr(v.url);
    case 'group':
      return true;
    default:
      return false;
  }
}

export function isEdge(v: unknown): v is CanvasEdge {
  return isRecord(v) && isStr(v.id) && isStr(v.fromNode) && isStr(v.toNode);
}

type Path = (string | number)[];

/** A small JSON reader that reports where each string value sits. Throws SyntaxError on invalid JSON. */
class JsonReader {
  private i = 0;

  constructor(
    private readonly s: string,
    private readonly onString: (path: Path, range: SourceRange) => void,
  ) {}

  document(): unknown {
    if (this.s.charCodeAt(0) === 0xfeff) this.i = 1;
    const value = this.value([]);
    this.ws();
    if (this.i < this.s.length) this.fail('Unexpected text after the JSON value');
    return value;
  }

  private fail(message: string): never {
    throw new SyntaxError(`${message} at offset ${this.i}`);
  }

  private ws() {
    while (this.i < this.s.length && ' \t\n\r'.includes(this.s[this.i]!)) this.i++;
  }

  private value(path: Path): unknown {
    this.ws();
    const c = this.s[this.i];
    if (c === '{') return this.object(path);
    if (c === '[') return this.array(path);
    if (c === '"') {
      const start = this.i;
      const value = this.string();
      this.onString(path, { start, end: this.i });
      return value;
    }
    for (const [word, v] of [['true', true], ['false', false], ['null', null]] as const) {
      if (this.s.startsWith(word, this.i)) {
        this.i += word.length;
        return v;
      }
    }
    const m = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    m.lastIndex = this.i;
    const num = m.exec(this.s);
    if (!num) this.fail('Unexpected character');
    this.i += num[0].length;
    return Number(num[0]);
  }

  private string(): string {
    const start = this.i++;
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === '\\') this.i += 2;
      else if (c === '"') {
        this.i++;
        return JSON.parse(this.s.slice(start, this.i)) as string;
      } else this.i++;
    }
    return this.fail('Unterminated string');
  }

  private object(path: Path): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    this.i++;
    this.ws();
    if (this.s[this.i] === '}') {
      this.i++;
      return out;
    }
    for (;;) {
      this.ws();
      if (this.s[this.i] !== '"') this.fail('Expected a property name');
      const key = this.string();
      this.ws();
      if (this.s[this.i++] !== ':') this.fail('Expected ":"');
      // defineProperty, so a "__proto__" key is data, never the prototype.
      Object.defineProperty(out, key, { value: this.value([...path, key]), enumerable: true, writable: true, configurable: true });
      this.ws();
      const c = this.s[this.i++];
      if (c === '}') return out;
      if (c !== ',') this.fail('Expected "," or "}"');
    }
  }

  private array(path: Path): unknown[] {
    const out: unknown[] = [];
    this.i++;
    this.ws();
    if (this.s[this.i] === ']') {
      this.i++;
      return out;
    }
    for (;;) {
      out.push(this.value([...path, out.length]));
      this.ws();
      const c = this.s[this.i++];
      if (c === ']') return out;
      if (c !== ',') this.fail('Expected "," or "]"');
    }
  }
}
