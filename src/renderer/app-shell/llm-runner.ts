import type { BufferStore } from '../../contracts/buffer-store';
import type { LlmTask, LlmTaskInvocation } from '../../contracts/llm';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { insertIntoArticlePart, markdownImageLink, setFrontmatterField } from '../../shared/llm/insert';
import { svgPlacement } from '../../shared/llm/svg';
import { relativePath } from '../../shared/references/resolve';
import { toWsPath, wsBasename, wsDirname, wsDuplicateName, wsJoin } from '../../shared/workspace-path';
import { api } from '../ipc';

export interface LlmDoneState {
  path: WsPath;
  beforeText: string;
  /** The note's text right after the task's edit, so Undo can take out only that edit. */
  afterText: string;
  /** Files the task created, with the text it wrote, so Undo leaves any later edits alone. */
  createdFiles: { path: WsPath; text: string }[];
  summary: string;
  primarySvg?: WsPath;
}

/** Lengths of the common start and end of `a` and `b`: what lies between is the one span that changed. */
function changedSpan(a: string, b: string): { prefix: number; suffix: number } {
  const max = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < max && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (suffix < max - prefix && a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)) suffix++;
  return { prefix, suffix };
}

/**
 * Moves `span` (offsets in `then`) through the edits that turned `then` into `now`.
 * Null when those edits touched the span itself, so its old offsets mean nothing.
 */
export function followSpan(span: { from: number; to: number }, then: string, now: string): { from: number; to: number } | null {
  if (then === now) return span;
  const { prefix, suffix } = changedSpan(then, now);
  if (span.to <= prefix) return span;
  const changedEnd = then.length - suffix;
  const delta = now.length - then.length;
  if (span.from >= changedEnd) return { from: span.from + delta, to: span.to + delta };
  return null;
}

/**
 * Takes a task's edit (`before` → `after`) back out of the note as it is `now`,
 * keeping everything written since. Null when the task's own text was changed or
 * cannot be found once, so nothing is guessed.
 */
export function revertLlmEdit(before: string, after: string, now: string): string | null {
  if (now === after) return before;
  const { prefix, suffix } = changedSpan(before, after);
  const removed = before.slice(prefix, before.length - suffix);
  const inserted = after.slice(prefix, after.length - suffix);
  const moved = followSpan({ from: prefix, to: after.length - suffix }, after, now);
  if (moved) return now.slice(0, moved.from) + removed + now.slice(moved.to);
  if (!inserted) return null;
  const at = now.indexOf(inserted);
  if (at < 0 || now.indexOf(inserted, at + 1) >= 0) return null;
  return now.slice(0, at) + removed + now.slice(at + inserted.length);
}

/** Where an editor-range task should write now, or null when edits made meanwhile touched that range. */
function currentRange(inv: LlmTaskInvocation, now: string): { from: number; to: number } | null {
  if (!inv.selectionRange) return null;
  return inv.sourceText === undefined ? inv.selectionRange : followSpan(inv.selectionRange, inv.sourceText, now);
}

/** The one place `needle` occurs in `text`, or -1 when it is missing or ambiguous. */
function uniqueIndex(text: string, needle: string): number {
  const at = needle ? text.indexOf(needle) : -1;
  return at >= 0 && text.indexOf(needle, at + 1) < 0 ? at : -1;
}

export interface ExecuteLlmDeps {
  buffers: BufferStore;
  svgDir: string;
  treeHas(path: WsPath): boolean;
  refreshTree(): Promise<void>;
}

function insertAtRange(source: string, from: number, to: number, snippet: string, replace: boolean): string {
  const safeFrom = Math.max(0, Math.min(from, source.length));
  const safeTo = Math.max(safeFrom, Math.min(to, source.length));
  if (replace) {
    return source.slice(0, safeFrom) + snippet + source.slice(safeTo);
  }
  const before = source.slice(0, safeTo);
  const after = source.slice(safeTo);
  const lead = before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = after.length === 0 ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return before + lead + snippet + trail + after;
}

function pickFramePaths(dir: WsPath, stem: string, count: number, treeHas: (p: WsPath) => boolean): WsPath[] {
  if (count <= 1) {
    const wanted = wsJoin(dir, `${stem}.svg`);
    return [treeHas(wanted) ? wsDuplicateName(wanted, treeHas) : wanted];
  }
  const make = (s: string) =>
    Array.from({ length: count }, (_, i) => wsJoin(dir, `${s}-${String(i + 1).padStart(2, '0')}.svg`));
  let candidate = stem;
  let n = 1;
  while (make(candidate).some((p) => treeHas(p))) {
    n++;
    candidate = `${stem}-${n}`;
  }
  return make(candidate);
}

/**
 * Runs a single LLM task via main IPC, writes any generated `.svg` file(s)
 * through `write-path`, refreshes the tree, and updates the live `FileBuffer`.
 */
export async function executeLlmInvocation(
  requestId: string,
  task: LlmTask,
  inv: LlmTaskInvocation,
  deps: ExecuteLlmDeps,
): Promise<{ ok: true; done: LlmDoneState } | { ok: false; cancelled?: boolean; error: string }> {
  const result = await api.invoke('llm:runTask', {
    requestId,
    taskId: inv.taskId,
    context: inv.context,
  });

  if (!result.ok) {
    return { ok: false, ...(result.cancelled ? { cancelled: true } : {}), error: result.error };
  }

  const buffer = deps.buffers.get(inv.path);
  if (!buffer) {
    return { ok: false, error: `Could not apply result because ${wsBasename(inv.path)} is no longer open.` };
  }
  const beforeText = buffer.text;
  const createdFiles: { path: WsPath; text: string }[] = [];
  const range = currentRange(inv, beforeText);

  if ((result.kind === 'svg-icon' || result.kind === 'svg-cycle') && result.svgs && result.svgs.length > 0) {
    const noteDir = wsDirname(inv.path);
    const suffix = inv.context.part === 'infobox' ? 'icon' : result.kind === 'svg-cycle' ? 'anim' : 'icon';
    const placement = svgPlacement(
      deps.svgDir,
      noteDir,
      inv.context.title,
      inv.context.part === 'section' ? inv.context.section : undefined,
      suffix,
    );
    const targetDir = placement.folder ? toWsPath(placement.folder) : ('' as WsPath);
    const framePaths = pickFramePaths(targetDir, placement.stem, result.svgs.length, deps.treeHas);

    try {
      for (let i = 0; i < framePaths.length; i++) {
        const created = await api.invoke('fs:createFile', framePaths[i]!, result.svgs[i]!);
        if (!created.ok) {
          throw new Error(`Could not save ${framePaths[i]!}: ${created.reason}`);
        }
        createdFiles.push({ path: framePaths[i]!, text: result.svgs[i]! });
      }
    } catch (err) {
      // Roll back partially written frames on failure.
      for (const { path: p } of createdFiles) {
        await api.invoke('fs:trash', p).catch(() => {});
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    await deps.refreshTree();

    const entryPath = createdFiles[0]!.path;
    const relPath = relativePath(noteDir, entryPath);
    const isAnimated = createdFiles.length > 1;
    const href = isAnimated ? `${relPath}?cycle=${behavior('svgFrameMs')}` : relPath;
    const alt = inv.context.section || inv.context.title || 'Illustration';

    let nextText: string;
    if (inv.target.kind === 'infobox') {
      nextText = setFrontmatterField(beforeText, 'image', href);
    } else if (range) {
      nextText = insertAtRange(beforeText, range.from, range.to, markdownImageLink(alt, href), false);
    } else {
      nextText = insertIntoArticlePart(beforeText, inv.target, markdownImageLink(alt, href));
    }

    deps.buffers.edit(inv.path, nextText, 'user');
    const where = inv.targetLabel || (inv.target.kind === 'infobox' ? 'Article infobox' : inv.target.sectionHeading ? `section "${inv.target.sectionHeading}"` : wsBasename(inv.path));
    const fileDesc = isAnimated ? `${createdFiles.length} animated SVG frames (${entryPath})` : entryPath;
    return {
      ok: true,
      done: {
        path: inv.path,
        beforeText,
        afterText: nextText,
        createdFiles,
        primarySvg: entryPath,
        summary: `Saved ${fileDesc} and inserted into ${where}.`,
      },
    };
  }

  if (result.kind === 'frontmatter' && result.field) {
    const val = result.list ?? result.text ?? '';
    const nextText = setFrontmatterField(beforeText, result.field, val);
    deps.buffers.edit(inv.path, nextText, 'user');
    return {
      ok: true,
      done: {
        path: inv.path,
        beforeText,
        afterText: nextText,
        createdFiles,
        summary: `Updated "${result.field}" with ${result.model}.`,
      },
    };
  }

  if (result.kind === 'replace-selection' && result.text) {
    // Replace exactly the selected source text, or nothing: a rewrite inserted beside the original duplicates it.
    const selection = inv.context.selection ?? '';
    let at: { from: number; to: number } | null = null;
    if (range && range.to > range.from && (!selection || beforeText.slice(range.from, range.to) === selection)) at = range;
    else {
      const idx = uniqueIndex(beforeText, selection);
      if (idx >= 0) at = { from: idx, to: idx + selection.length };
    }
    if (!at) {
      return {
        ok: false,
        error: `Could not find the selected text in ${wsBasename(inv.path)}, so nothing was replaced. ` +
          'Select it in the Markdown editor (Edit in Markdown) and run the task again.',
      };
    }
    const nextText = insertAtRange(beforeText, at.from, at.to, result.text, true);
    deps.buffers.edit(inv.path, nextText, 'user');
    return {
      ok: true,
      done: {
        path: inv.path,
        beforeText,
        afterText: nextText,
        createdFiles,
        summary: `Applied "${task.name}" with ${result.model}.`,
      },
    };
  }

  if (result.text) {
    const nextText = range
      ? insertAtRange(beforeText, range.from, range.to, result.text, false)
      : insertIntoArticlePart(beforeText, inv.target, result.text);
    deps.buffers.edit(inv.path, nextText, 'user');
    const where = inv.targetLabel || wsBasename(inv.path);
    return {
      ok: true,
      done: {
        path: inv.path,
        beforeText,
        afterText: nextText,
        createdFiles,
        summary: `Inserted "${task.name}" into ${where}.`,
      },
    };
  }

  return { ok: false, error: 'Task produced no output.' };
}
