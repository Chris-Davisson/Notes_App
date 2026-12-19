import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import type { AddTaskRequest, AddTaskResult, MoveOptions, OperationResult, OperationSummary, RedoResult, UndoResult } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';
import type { MutationResult } from '../../contracts/write-path';
import { behavior } from '../../shared/config';
import type { RewriteResult } from '../../shared/references/rewrite';
import { insertLinkedTask } from '../../shared/kanban-format/tasks';
import { sourceType } from '../../shared/references/scan';
import { wsBasename, wsDirname, wsIsWithin, wsPathKey } from '../../shared/workspace-path';
import type { RewriteSource } from '../reference-index';
import type { TrashSnapshot, WritePath } from '../write-path';

/**
 * Block: operation-stack (main). Workspace-level undoable operations (VISION
 * Clarification 8). Each operation remembers the mtime of every file it
 * touched; undo refuses with `changedSince` when any of them changed, unless
 * forced, so it never lands blindly over an agent's later work. The stack
 * lives for the workspace session.
 *
 * A move can rewrite every reference to what moved (VISION Clarification 7):
 * the move and all its rewrites are one operation and one undo.
 */
export interface OperationStackOptions {
  writePath: Pick<WritePath, 'readText' | 'writeText' | 'move' | 'trash' | 'trashForUndo' | 'restoreTrash'>;
  trashUndoMaxBytes?: number;
  operationMaxBytes?: number;
  history: { readBlob(hash: string): Promise<string | null> };
  access: { resolve(path: WsPath): Promise<string> };
  references?: {
    settled(): Promise<void>;
    prepareRewrite(
      moves: { from: WsPath; to: WsPath }[],
      movedAlready?: boolean,
    ): Promise<{ sources: RewriteSource[]; rewrite(text: string, src: RewriteSource): RewriteResult }>;
  };
  caseInsensitive?: boolean;
  now?: () => number;
  newId?: () => string;
  onChanged?: (operations: OperationSummary[]) => void;
}

/** A file an operation rewrote: its text before and after, and its mtime right after. */
interface Rewritten {
  path: WsPath;
  mtimeMs: number;
  undoneMtimeMs: number | null;
  previous: { text: string; bom: boolean };
  next: { text: string; bom: boolean };
}

/** What undo and redo need, per kind. `mtimeMs` is the touched file's mtime right after the operation. */
type Inverse =
  | { kind: 'trash'; snapshot: TrashSnapshot }
  | { kind: 'task'; path: WsPath; previous: string | null; next: string; bom: boolean; version: AddTaskRequest['version'] }
  | { kind: 'move'; from: WsPath; to: WsPath; mtimeMs: number; undoneMtimeMs: number | null; rewrites: Rewritten[] }
  | {
      kind: 'restore';
      path: WsPath;
      mtimeMs: number;
      undoneMtimeMs: number | null;
      previous: { text: string; bom: boolean } | null;
      next: { text: string; bom: boolean };
    }
  | { kind: 'rewrite'; rewrites: Rewritten[] };

interface Operation {
  bytes: number;
  summary: OperationSummary;
  inverse: Inverse;
}

export type OperationStack = ReturnType<typeof createOperationStack>;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function createOperationStack(options: OperationStackOptions) {
  const now = options.now ?? Date.now;
  const newId = options.newId ?? randomUUID;
  const caseInsensitive = options.caseInsensitive ?? false;
  const key = (p: WsPath) => wsPathKey(p, caseInsensitive);
  const relocated = (path: WsPath, oldBase: WsPath, newBase: WsPath): WsPath => {
    if (key(path) === key(oldBase)) return newBase;
    if (oldBase && wsIsWithin(path, oldBase, caseInsensitive)) {
      const suffix = path.slice(oldBase.length);
      return (newBase ? `${newBase}${suffix}` : suffix.slice(1)) as WsPath;
    }
    return path;
  };
  const operations: Operation[] = [];
  let trashBudget = options.trashUndoMaxBytes ?? behavior('trashUndoMaxBytes');
  let operationBudget = options.operationMaxBytes ?? behavior('operationHistoryMaxBytes');
  let operationBytes = 0;
  let trashBytes = 0;
  let queue: Promise<unknown> = Promise.resolve();

  /** One operation or undo at a time, so an undo's mtime check and its write see the same disk. */
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  }

  const list = (): OperationSummary[] => operations.map((o) => ({ ...o.summary, touched: [...o.summary.touched] })).reverse();
  const changed = () => options.onChanged?.(list());

  async function mtimeOf(path: WsPath): Promise<number | null> {
    try {
      return (await lstat(await options.access.resolve(path))).mtimeMs;
    } catch {
      return null;
    }
  }

  function trim() {
    // Trash is charged separately, including snapshot metadata from write-path.
    for (let i = 0; i < operations.length && (trashBytes > trashBudget || operationBytes > operationBudget);) {
      const op = operations[i]!;
      const trash = op.inverse.kind === 'trash';
      if (trash ? trashBytes <= trashBudget : operationBytes <= operationBudget) {
        i++;
        continue;
      }
      operations.splice(i, 1);
      if (trash) trashBytes -= op.bytes;
      else operationBytes -= op.bytes;
    }
  }

  function push(kind: OperationSummary['kind'], label: string, touched: WsPath[], inverse: Inverse): Extract<OperationResult, { ok: true }> {
    const summary: OperationSummary = {
      id: newId(),
      kind,
      label,
      time: now(),
      touched,
      ...(inverse.kind === 'move' ? { from: inverse.from } : {}),
      undone: false,
    };
    const bytes = inverse.kind === 'trash' ? inverse.snapshot.size : Buffer.byteLength(JSON.stringify({ summary, inverse }));
    operations.push({ summary, inverse, bytes });
    if (inverse.kind === 'trash') trashBytes += bytes;
    else operationBytes += bytes;
    trim();
    changed();
    return { ok: true, operation: { ...summary, touched: [...touched] } };
  }

  function failed(result: Exclude<MutationResult, { ok: true }>): Extract<OperationResult, { ok: false }> {
    if (result.reason === 'conflict') return { ok: false, reason: 'conflict' };
    if (result.reason === 'exists' || result.reason === 'notFound') return { ok: false, reason: result.reason, ...(result.message ? { message: result.message } : {}) };
    return {
      ok: false,
      reason: 'error',
      message: result.reason === 'denied' ? `Denied: ${result.message ?? ''}` : (result.message ?? 'Failed'),
      ...(result.noUndo ? { noUndo: true as const } : {}),
    };
  }

  /**
   * Rewrites each source in place through write-path, against the mtime it
   * was read at. A file that changed in between, or is in `skip`, is left
   * alone; its links show as broken.
   */
  async function rewriteAll(
    prepared: Awaited<ReturnType<NonNullable<OperationStackOptions['references']>['prepareRewrite']>>,
    skip: ReadonlySet<string>,
  ): Promise<{ rewrites: Rewritten[]; links: number }> {
    const rewrites: Rewritten[] = [];
    let links = 0;
    for (const src of prepared.sources) {
      if (skip.has(key(src.oldPath)) || skip.has(key(src.newPath))) continue;
      const read = await options.writePath.readText(src.newPath);
      if (!read.ok || read.content.readOnly) continue;
      const r = prepared.rewrite(read.content.text, src);
      if (r.changed === 0) continue;
      const written = await options.writePath.writeText({ path: src.newPath, text: r.text, bom: read.content.bom, expectedMtimeMs: read.content.mtimeMs, ...(read.content.contentHash ? { expectedHash: read.content.contentHash } : {}), source: 'rewrite' });
      if (!written.ok) continue;
      rewrites.push({
        path: src.newPath,
        mtimeMs: written.stat.mtimeMs,
        undoneMtimeMs: null,
        previous: { text: read.content.text, bom: read.content.bom },
        next: { text: r.text, bom: read.content.bom },
      });
      links += r.changed;
    }
    return { rewrites, links };
  }

  const linkNote = (links: number, files: number) => (links ? ` (${plural(links, 'link')} in ${plural(files, 'file')})` : '');

  /** A recovered file can have a slightly different timestamp on disk. Keep earlier moves undoable. */
  function restoredVersion(snapshot: TrashSnapshot, path: WsPath, mtimeMs: number) {
    const entry = snapshot.entries.get(path)!;
    if (entry.mtimeMs === mtimeMs) return;
    for (const { inverse: inv, summary } of operations) {
      if (summary.undone || inv.kind !== 'move') continue;
      if (key(inv.to) === key(path) && inv.mtimeMs === entry.mtimeMs) inv.mtimeMs = mtimeMs;
      for (const r of inv.rewrites) {
        if (key(r.path) === key(path) && r.mtimeMs === entry.mtimeMs) r.mtimeMs = mtimeMs;
      }
    }
    entry.mtimeMs = mtimeMs;
  }

  async function replayTrash(op: Operation, snapshot: TrashSnapshot, undo: boolean): Promise<UndoResult & RedoResult> {
    const result = undo
      ? await options.writePath.restoreTrash(snapshot)
      : await options.writePath.trashForUndo(snapshot.path, trashBudget, snapshot);
    if (!result.ok) {
      if (result.reason === 'conflict' || result.reason === 'exists' || result.reason === 'notFound') {
        return { ok: false, reason: 'changedSince', changed: [snapshot.path] };
      }
      return { ok: false, reason: 'error', message: result.message ?? result.reason };
    }
    if ('restored' in result) {
      for (const [path, stat] of result.restored) restoredVersion(snapshot, path, stat.mtimeMs);
    }
    op.summary.undone = undo;
    changed();
    return { ok: true };
  }

  // Task undo must never replace later board work, even if a caller requests
  // a forced undo or a manual edit retained the previous modification time.
  async function replayTask(op: Operation, inv: Extract<Inverse, { kind: 'task' }>, undo: boolean): Promise<UndoResult & RedoResult> {
    const { path, version, bom } = inv;
    const text = undo ? inv.previous : inv.next;
    const written = text === null
      ? await options.writePath.trash(path, version!.hash)
      : await options.writePath.writeText({
          path, text, bom, expectedMtimeMs: version?.mtimeMs ?? null,
          ...(version ? { expectedHash: version.hash } : {}), source: 'rewrite',
        });
    if (!written.ok) {
      if (written.reason === 'conflict' || written.reason === 'exists' || written.reason === 'notFound') return { ok: false, reason: 'changedSince', changed: [path] };
      return { ok: false, reason: 'error', message: written.message ?? written.reason };
    }
    inv.version = text === null ? null : { hash: written.contentHash!, mtimeMs: written.stat.mtimeMs };
    op.summary.undone = undo;
    changed();
    return { ok: true };
  }

  return {
    list,
    setLimits: (maxBytes: number, trashMaxBytes: number) => serial(async () => {
      operationBudget = maxBytes;
      trashBudget = trashMaxBytes;
      const before = operations.length;
      trim();
      if (operations.length !== before) changed();
    }),

    trash: (path: WsPath): Promise<OperationResult> =>
      serial(async () => {
        const result = await options.writePath.trashForUndo(path, trashBudget);
        if (!result.ok) return failed(result);
        const { snapshot } = result;
        return push('trash', `Delete ${wsBasename(path)}`, [...snapshot.entries.keys()], { kind: 'trash', snapshot });
      }),

    addTask: (request: AddTaskRequest, beforeWrite?: () => Promise<void>): Promise<AddTaskResult> =>
      serial(async () => {
        const { source, board, version } = request;
        if (key(source) === key(board) || (await mtimeOf(source)) === null) return { ok: false, reason: 'notFound', message: 'The source note has moved or is unavailable.' };
        const read = version ? await options.writePath.readText(board) : null;
        if (read && (!read.ok || read.content.readOnly || !version?.hash || read.content.contentHash !== version.hash || read.content.mtimeMs !== version.mtimeMs)) {
          return { ok: false, reason: 'conflict', message: 'This board changed. Reload its lists before adding the task.' };
        }
        const previous = read?.ok ? read.content.text : null;
        const bom = read?.ok ? read.content.bom : false;
        let planned: ReturnType<typeof insertLinkedTask>;
        try {
          planned = insertLinkedTask(request, previous);
        } catch (error) {
          return { ok: false, reason: 'error', message: error instanceof Error ? error.message : 'Could not add this task.' };
        }
        await beforeWrite?.();
        const written = await options.writePath.writeText({
          path: board, text: planned.text, bom, expectedMtimeMs: version?.mtimeMs ?? null,
          ...(version ? { expectedHash: version.hash } : {}), source: 'rewrite',
        });
        if (!written.ok) return failed(written);
        const result = push('addTask', `Add task to ${wsBasename(board)}`, [board], {
          kind: 'task', path: board, previous, next: planned.text, bom,
          version: { mtimeMs: written.stat.mtimeMs, hash: written.contentHash! },
        });
        return { ...result, task: planned.task };
      }),

    /** Write-path move; history renames the log through its hook. With `rewriteReferences`, every reference follows. */
    move: (from: WsPath, to: WsPath, moveOptions?: MoveOptions): Promise<OperationResult> =>
      serial(async () => {
        const refs = moveOptions?.rewriteReferences ? options.references : undefined;
        // Decided before the move, while wikilinks still resolve to the files as they are.
        if (refs) await refs.settled();
        const prepared = await refs?.prepareRewrite([{ from, to }]);
        const result = await options.writePath.move({ from, to });
        if (!result.ok) return failed(result);
        const { rewrites, links } = prepared ? await rewriteAll(prepared, new Set((moveOptions?.skip ?? []).map(key))) : { rewrites: [], links: 0 };
        // After the rewrites: writing inside a moved folder changes the folder's own mtime.
        const mtimeMs = (await mtimeOf(to)) ?? result.stat.mtimeMs;
        const verb = wsDirname(from) === wsDirname(to) ? `Rename ${wsBasename(from)} to ${wsBasename(to)}` : `Move ${wsBasename(from)} to ${wsDirname(to) || 'workspace'}`;
        return push('move', verb + linkNote(links, rewrites.length), [to, ...rewrites.map((r) => r.path)], { kind: 'move', from, to, mtimeMs, undoneMtimeMs: null, rewrites });
      }),

    /** Writes a history version back as a `restore`; a deleted file is recreated. */
    restore: (path: WsPath, hash: string): Promise<OperationResult> =>
      serial(async () => {
        const text = await options.history.readBlob(hash);
        if (text === null) return { ok: false, reason: 'notFound', message: 'That version is no longer in history' };
        const current = await options.writePath.readText(path);
        if (!current.ok && current.reason !== 'notFound') return { ok: false, reason: 'error', message: `Cannot restore over this file (${current.reason})` };
        if (current.ok && current.content.readOnly === 'original') return { ok: false, reason: 'error', message: 'Back up the original document in Rich view before restoring a version.' };
        if (current.ok && current.content.readOnly) return { ok: false, reason: 'error', message: 'The file is too large to restore over' };
        const bom = current.ok ? current.content.bom : false;
        const result = await options.writePath.writeText({
          path,
          text,
          bom,
          expectedMtimeMs: current.ok ? current.content.mtimeMs : null,
          ...(current.ok && current.content.contentHash ? { expectedHash: current.content.contentHash } : {}),
          source: 'restore',
        });
        if (!result.ok) return failed(result);
        const previous = current.ok ? { text: current.content.text, bom: current.content.bom } : null;
        return push('restore', `Restore ${wsBasename(path)}`, [path], { kind: 'restore', path, mtimeMs: result.stat.mtimeMs, undoneMtimeMs: null, previous, next: { text, bom } });
      }),

    /** Points every link in `source` written as `raw` at `target` (Broken References). */
    repairReference: (source: WsPath, raw: string, target: WsPath): Promise<OperationResult> =>
      serial(async () => {
        const read = await options.writePath.readText(source);
        if (!read.ok) return { ok: false, reason: read.reason === 'notFound' ? 'notFound' : 'error', message: `Cannot read ${source}` };
        const type = sourceType(source);
        // md-bridge loads on first use, never at startup.
        const { retargetMarkdown, retargetCanvas } = await import('../../shared/references/rewrite');
        const r =
          type === 'markdown' ? retargetMarkdown(read.content.text, source, raw, target) : type === 'canvas' ? retargetCanvas(read.content.text, raw, target) : null;
        if (!r || r.changed === 0) return { ok: false, reason: 'notFound', message: `No link to ${raw} in ${source}` };
        const written = await options.writePath.writeText({ path: source, text: r.text, bom: read.content.bom, expectedMtimeMs: read.content.mtimeMs, ...(read.content.contentHash ? { expectedHash: read.content.contentHash } : {}), source: 'rewrite' });
        if (!written.ok) return failed(written);
        const rewrites: Rewritten[] = [
          {
            path: source,
            mtimeMs: written.stat.mtimeMs,
            undoneMtimeMs: null,
            previous: { text: read.content.text, bom: read.content.bom },
            next: { text: r.text, bom: read.content.bom },
          },
        ];
        return push('referenceRepair', `Point ${plural(r.changed, 'link')} in ${wsBasename(source)} at ${target}`, [source], { kind: 'rewrite', rewrites });
      }),

    /**
     * Rewrites references after moves made outside the app (VISION
     * Clarification 7). The moves already happened, so undo reverts only the
     * rewrites. Null when nothing needed rewriting.
     */
    externalMoves: (moves: { from: WsPath; to: WsPath }[]): Promise<OperationSummary | null> =>
      serial(async () => {
        const refs = options.references;
        if (!refs) return null;
        await refs.settled();
        const { rewrites, links } = await rewriteAll(await refs.prepareRewrite(moves, true), new Set());
        if (rewrites.length === 0) return null;
        const first = moves[0]!;
        const what = moves.length === 1 ? `${wsBasename(first.from)} moved to ${wsDirname(first.to) || 'workspace'}` : `${plural(moves.length, 'file')} moved`;
        const result = push('referenceRepair', `Update links after ${what} outside the app` + linkNote(links, rewrites.length), rewrites.map((r) => r.path), { kind: 'rewrite', rewrites });
        return result.ok ? result.operation : null;
      }),

    undo: (id: string, force: boolean): Promise<UndoResult> =>
      serial(async () => {
        const op = operations.find((o) => o.summary.id === id);
        if (!op) return { ok: false, reason: 'notFound' };
        if (op.summary.undone) return { ok: false, reason: 'alreadyUndone' };
        const inv = op.inverse;
        if (inv.kind === 'trash') return replayTrash(op, inv.snapshot, true);
        if (inv.kind === 'task') return replayTask(op, inv, true);

        const expected: { path: WsPath; mtimeMs: number }[] =
          inv.kind === 'restore' ? [{ path: inv.path, mtimeMs: inv.mtimeMs }] : inv.kind === 'move' ? [{ path: inv.to, mtimeMs: inv.mtimeMs }, ...inv.rewrites] : inv.rewrites;
        const current = new Map<WsPath, number | null>();
        for (const e of expected) current.set(e.path, await mtimeOf(e.path));
        const changedSince = expected.filter((e) => current.get(e.path) !== e.mtimeMs).map((e) => e.path);
        if (changedSince.length && !force) return { ok: false, reason: 'changedSince', changed: changedSince };

        const fail = (result: Exclude<MutationResult, { ok: true }>, path: WsPath): UndoResult =>
          result.reason === 'conflict'
            ? { ok: false, reason: 'changedSince', changed: [path] }
            : { ok: false, reason: 'error', message: result.reason === 'exists' ? `${path} exists` : (result.message ?? result.reason) };

        // Rewrites first: for a move they sit at the moved paths, which the move-back changes.
        const rewrites = inv.kind === 'restore' ? [] : inv.rewrites;
        for (const r of rewrites) {
          const result = await options.writePath.writeText({ path: r.path, text: r.previous.text, bom: r.previous.bom, expectedMtimeMs: current.get(r.path) ?? null, source: 'rewrite' });
          if (!result.ok) return fail(result, r.path);
        }
        if (inv.kind === 'move') {
          const result = await options.writePath.move({ from: inv.to, to: inv.from });
          if (!result.ok) return fail(result.reason === 'exists' ? { ok: false, reason: 'exists' } : result, inv.from);
          for (const r of inv.rewrites) r.undoneMtimeMs = await mtimeOf(relocated(r.path, inv.to, inv.from));
          inv.undoneMtimeMs = await mtimeOf(inv.from);
        } else if (inv.kind === 'restore') {
          const result =
            inv.previous === null
              ? await options.writePath.trash(inv.path)
              : await options.writePath.writeText({ path: inv.path, text: inv.previous.text, bom: inv.previous.bom, expectedMtimeMs: current.get(inv.path) ?? null, source: 'restore' });
          if (!result.ok) return fail(result, inv.path);
          inv.undoneMtimeMs = inv.previous === null ? null : result.stat.mtimeMs;
        } else {
          for (const r of inv.rewrites) r.undoneMtimeMs = await mtimeOf(r.path);
        }
        op.summary.undone = true;
        changed();
        return { ok: true };
      }),

    redo: (id: string, force: boolean): Promise<RedoResult> =>
      serial(async () => {
        const op = operations.find((o) => o.summary.id === id);
        if (!op) return { ok: false, reason: 'notFound' };
        if (!op.summary.undone) return { ok: false, reason: 'notUndone' };
        const inv = op.inverse;
        if (inv.kind === 'trash') return replayTrash(op, inv.snapshot, false);
        if (inv.kind === 'task') return replayTask(op, inv, false);

        const expected: { path: WsPath; mtimeMs: number | null }[] =
          inv.kind === 'restore'
            ? [{ path: inv.path, mtimeMs: inv.undoneMtimeMs }]
            : inv.kind === 'move'
              ? [{ path: inv.from, mtimeMs: inv.undoneMtimeMs }, ...inv.rewrites.map((r) => ({ path: relocated(r.path, inv.to, inv.from), mtimeMs: r.undoneMtimeMs }))]
              : inv.rewrites.map((r) => ({ path: r.path, mtimeMs: r.undoneMtimeMs }));
        const current = new Map<WsPath, number | null>();
        for (const e of expected) current.set(e.path, await mtimeOf(e.path));
        const changedSince = [...new Set(expected.filter((e) => current.get(e.path) !== e.mtimeMs).map((e) => e.path))];
        if (changedSince.length && !force) return { ok: false, reason: 'changedSince', changed: changedSince };

        const fail = (result: Exclude<MutationResult, { ok: true }>, path: WsPath): RedoResult =>
          result.reason === 'conflict'
            ? { ok: false, reason: 'changedSince', changed: [path] }
            : { ok: false, reason: 'error', message: result.reason === 'exists' ? `${path} exists` : (result.message ?? result.reason) };

        if (inv.kind === 'move') {
          const moved = await options.writePath.move({ from: inv.from, to: inv.to });
          if (!moved.ok) return fail(moved.reason === 'exists' ? { ok: false, reason: 'exists' } : moved, inv.to);
          for (const r of inv.rewrites) {
            const curMtime = await mtimeOf(r.path);
            const written = await options.writePath.writeText({ path: r.path, text: r.next.text, bom: r.next.bom, expectedMtimeMs: curMtime, source: 'rewrite' });
            if (!written.ok) return fail(written, r.path);
            r.mtimeMs = written.stat.mtimeMs;
          }
          inv.mtimeMs = (await mtimeOf(inv.to)) ?? moved.stat.mtimeMs;
        } else if (inv.kind === 'restore') {
          const written = await options.writePath.writeText({
            path: inv.path,
            text: inv.next.text,
            bom: inv.next.bom,
            expectedMtimeMs: current.get(inv.path) ?? null,
            source: 'restore',
          });
          if (!written.ok) return fail(written, inv.path);
          inv.mtimeMs = written.stat.mtimeMs;
        } else {
          for (const r of inv.rewrites) {
            const written = await options.writePath.writeText({ path: r.path, text: r.next.text, bom: r.next.bom, expectedMtimeMs: current.get(r.path) ?? null, source: 'rewrite' });
            if (!written.ok) return fail(written, r.path);
            r.mtimeMs = written.stat.mtimeMs;
          }
        }
        op.summary.undone = false;
        changed();
        return { ok: true };
      }),

    /** Waits for the running operation, if any. */
    close: () => serial(async () => {}),
  };
}
