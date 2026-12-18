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
  createdFiles: WsPath[];
  summary: string;
  primarySvg?: WsPath;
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
  const createdFiles: WsPath[] = [];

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
        createdFiles.push(framePaths[i]!);
      }
    } catch (err) {
      // Roll back partially written frames on failure.
      for (const p of createdFiles) {
        await api.invoke('fs:trash', p).catch(() => {});
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    await deps.refreshTree();

    const entryPath = createdFiles[0]!;
    const relPath = relativePath(noteDir, entryPath);
    const isAnimated = createdFiles.length > 1;
    const href = isAnimated ? `${relPath}?cycle=${behavior('svgFrameMs')}` : relPath;
    const alt = inv.context.section || inv.context.title || 'Illustration';

    let nextText: string;
    if (inv.target.kind === 'infobox') {
      nextText = setFrontmatterField(beforeText, 'image', href);
    } else if (inv.selectionRange) {
      nextText = insertAtRange(beforeText, inv.selectionRange.from, inv.selectionRange.to, markdownImageLink(alt, href), false);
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
        createdFiles,
        summary: `Updated "${result.field}" with ${result.model}.`,
      },
    };
  }

  if (result.kind === 'replace-selection' && result.text) {
    let nextText: string;
    if (inv.selectionRange && inv.selectionRange.to > inv.selectionRange.from) {
      const currentSlice = beforeText.slice(inv.selectionRange.from, inv.selectionRange.to);
      if (!inv.context.selection || currentSlice === inv.context.selection) {
        nextText = insertAtRange(beforeText, inv.selectionRange.from, inv.selectionRange.to, result.text, true);
      } else {
        const idx = beforeText.indexOf(inv.context.selection);
        nextText = idx >= 0
          ? insertAtRange(beforeText, idx, idx + inv.context.selection.length, result.text, true)
          : insertIntoArticlePart(beforeText, inv.target, result.text);
      }
    } else if (inv.context.selection && beforeText.includes(inv.context.selection)) {
      const idx = beforeText.indexOf(inv.context.selection);
      nextText = insertAtRange(beforeText, idx, idx + inv.context.selection.length, result.text, true);
    } else {
      nextText = insertIntoArticlePart(beforeText, inv.target, result.text);
    }
    deps.buffers.edit(inv.path, nextText, 'user');
    return {
      ok: true,
      done: {
        path: inv.path,
        beforeText,
        createdFiles,
        summary: `Applied "${task.name}" with ${result.model}.`,
      },
    };
  }

  if (result.text) {
    const nextText = inv.selectionRange
      ? insertAtRange(beforeText, inv.selectionRange.from, inv.selectionRange.to, result.text, false)
      : insertIntoArticlePart(beforeText, inv.target, result.text);
    deps.buffers.edit(inv.path, nextText, 'user');
    const where = inv.targetLabel || wsBasename(inv.path);
    return {
      ok: true,
      done: {
        path: inv.path,
        beforeText,
        createdFiles,
        summary: `Inserted "${task.name}" into ${where}.`,
      },
    };
  }

  return { ok: false, error: 'Task produced no output.' };
}
