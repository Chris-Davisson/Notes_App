import { parser as htmlParser } from '@lezer/html';
import { fileKindOf } from '../file-kind';
import { isRelativeTarget } from './scan';
import type { SourceRange } from '../../contracts/md-bridge';
import type { WsPath } from '../../contracts/paths';
import { parseCanvas } from '../canvas-format';
import { extractLinks } from '../md-bridge/links';
import { linkText, resolveCanvasTarget, resolveLinkTarget, targetSuffix, wikiText } from './resolve';

/**
 * Rewrites one source file's references after a move (VISION Clarification 7).
 * Pulls in md-bridge (remark): the main process loads this module on first
 * use, so it costs nothing at startup.
 * Markdown is re-read with md-bridge, so only text md-bridge located exactly
 * is replaced; `.canvas` file nodes are replaced by their JSON string token.
 * Every other character of the file is left as it was.
 */
export interface Edit {
  range: SourceRange;
  text: string;
}

export interface RewriteResult {
  text: string;
  /** Links whose text changed. */
  changed: number;
  /** Links that needed a change but whose text could not be located exactly. */
  unlocatable: number;
}

/** Where a path is after the move, or null when the move does not touch it. */
export type Relocate = (path: WsPath) => WsPath | null;

export interface MarkdownContext {
  /** Where the source file was before the move, and is after it. */
  oldPath: WsPath;
  newPath: WsPath;
  relocate: Relocate;
  /**
   * Where the file a wikilink named before the move is now, when the move
   * touched it; null otherwise (missing, ambiguous, or not moved).
   */
  wikiTarget(raw: string): WsPath | null;
}

export function applyEdits(text: string, edits: readonly Edit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.range.start - a.range.start)) out = out.slice(0, e.range.start) + e.text + out.slice(e.range.end);
  return out;
}

export function rewriteMarkdown(text: string, ctx: MarkdownContext): RewriteResult {
  const edits: Edit[] = [];
  let unlocatable = 0;
  for (const link of extractLinks(text)) {
    let next: string | null = null;
    if (link.kind === 'wikiLink') {
      const moved = ctx.wikiTarget(link.target);
      if (moved) {
        const t = wikiText(moved, link.target);
        if (t !== link.target) next = t;
      }
    } else {
      const target = resolveLinkTarget(ctx.oldPath, link.target);
      if (!target) continue;
      const finalTarget = ctx.relocate(target) ?? target;
      if (finalTarget === target && ctx.oldPath === ctx.newPath) continue;
      const angle = !!link.targetRange && text[link.targetRange.start - 1] === '<';
      const t = linkText(ctx.newPath, finalTarget, link.target, angle);
      if (t !== link.target) next = t;
    }
    if (next === null) continue;
    if (link.targetRange) edits.push({ range: link.targetRange, text: next });
    else unlocatable++;
  }
  return { text: applyEdits(text, edits), changed: edits.length, unlocatable };
}

/** Only change real HTML attributes, never matching strings in scripts or comments. */
export function rewriteHtmlImages(text: string, oldPath: WsPath, newPath: WsPath, relocate: Relocate): RewriteResult {
  const edits: Edit[] = [];
  htmlParser.parse(text).iterate({
    enter({ name, node }) {
      if (name !== 'Attribute') return;
      const attr = node.getChild('AttributeName');
      if (!attr || !/^(src|href)$/i.test(text.slice(attr.from, attr.to))) return;
      const quoted = node.getChild('AttributeValue');
      const value = quoted ?? node.getChild('UnquotedAttributeValue');
      if (!value) return;
      const start = value.from + (quoted ? 1 : 0);
      const end = value.to - (quoted ? 1 : 0);
      const raw = text.slice(start, end);
      if (!isRelativeTarget(raw)) return;
      const target = resolveLinkTarget(oldPath, raw);
      if (!target || fileKindOf(target) !== 'image') return;
      const moved = relocate(target);
      if (!moved) return;
      const next = linkText(newPath, moved, raw.replace(/[#?].*$/s, ''), false)
        .replace(/['"&=`]/g, (c) => '%' + c.charCodeAt(0).toString(16)) + targetSuffix(raw);
      if (raw !== next) edits.push({ range: { start, end }, text: next });
    },
  });
  return { text: applyEdits(text, edits), changed: edits.length, unlocatable: 0 };
}

export function rewriteCanvas(text: string, relocate: Relocate): RewriteResult {
  const parsed = parseCanvas(text);
  if (!parsed.ok) return { text, changed: 0, unlocatable: 0 };
  const edits: Edit[] = [];
  for (const ref of parsed.canvas.fileRefs) {
    const target = resolveCanvasTarget(ref.file);
    const moved = target && relocate(target);
    if (moved && moved !== ref.file) edits.push({ range: ref.range, text: JSON.stringify(moved) });
  }
  return { text: applyEdits(text, edits), changed: edits.length, unlocatable: 0 };
}

/** Points every Markdown link in `text` written as `raw` at `target` (Broken References). */
export function retargetMarkdown(text: string, source: WsPath, raw: string, target: WsPath): RewriteResult {
  const edits: Edit[] = [];
  let unlocatable = 0;
  for (const link of extractLinks(text)) {
    if (link.target !== raw) continue;
    const angle = !!link.targetRange && text[link.targetRange.start - 1] === '<';
    const next = link.kind === 'wikiLink' ? wikiText(target, raw) : linkText(source, target, raw, angle);
    if (link.targetRange) edits.push({ range: link.targetRange, text: next });
    else unlocatable++;
  }
  return { text: applyEdits(text, edits), changed: edits.length, unlocatable };
}

/** Points every `.canvas` file node whose `file` is `raw` at `target`. */
export function retargetCanvas(text: string, raw: string, target: WsPath): RewriteResult {
  const parsed = parseCanvas(text);
  if (!parsed.ok) return { text, changed: 0, unlocatable: 0 };
  const edits = parsed.canvas.fileRefs.filter((r) => r.file === raw).map((r) => ({ range: r.range, text: JSON.stringify(target) }));
  return { text: applyEdits(text, edits), changed: edits.length, unlocatable: 0 };
}

