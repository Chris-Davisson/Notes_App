import { buildBundle } from '../context-bundler';
import type { BundleScope } from '../../contracts/context-bundler';
import type { ZodType } from 'zod';
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentClient, AgentMode } from '../../contracts/agent-support';
import type { WorkspaceInfo } from '../../contracts/access';
import type { FileStat, TextFileContent, WsPath } from '../../contracts/paths';
import { isTaskBoard } from '../../shared/kanban-format/tasks';
import { parseKanban } from '../../shared/kanban-format';
import type { ReferenceIndex } from '../reference-index';
import type { OperationStack } from '../operation-stack';
import { actions, allowed, discover, type Action, type ArticleInput } from './actions';
import { checkAnchor, checkNote, editNote, editSpatial, outline, wikiIndex } from './documents';
import { agentDocument, agentPath } from '../../shared/agent-path';
import { articleMarkdown, factKey, isHeaderKey } from '../../shared/article';
import { linkText } from '../../shared/references/resolve';
import { behavior } from '../../shared/config';
import { toWsPath, wsDirname } from '../../shared/workspace-path';
import type { Scanner } from '../workspace-scanner';
import type { WritePath } from '../write-path';
import type { TextIndex } from '../text-index';
import { listen, ToolError } from './connection';
import { tools, type ToolName } from './tools';

interface Options {
  info: WorkspaceInfo;
  root: string;
  caseInsensitive: boolean;
  startBackground(): void;
  profile: string;
  bridge: string;
  scanner: Pick<Scanner, 'list' | 'listed'>;
  writePath: Pick<WritePath, 'readText' | 'writeText' | 'createFile' | 'readPreview'>;
  text: Pick<TextIndex, 'searchDocuments'> | null;
  refs: Pick<ReferenceIndex, 'incoming' | 'outgoing'>;
  ops: Pick<OperationStack, 'addTask'>;
  check(id: string, paths: WsPath[]): void;
  saved(path: WsPath, created: boolean): void;
  changed(mode: AgentMode): void;
}

const PAGE_SIZE = 100;

function parse<T>(tool: { schema: ZodType<T> }, args: unknown): T {
  const result = tool.schema.safeParse(args);
  if (!result.success) throw new ToolError('Invalid arguments. ' + result.error.issues.slice(0, 3).map((i) => i.path.join('.') + ' ' + i.message).join(', '));
  return result.data;
}

export function createAgentSupport(options: Options) {
  const { info, scanner, text, writePath, root } = options;
  const file = join(options.profile, 'agent-connections', info.id + '.json');
  let mode: AgentMode = 'off';
  let active: WsPath | null = null;
  let stop: (() => Promise<void>) | undefined;
  let closed = false;
  let pending = Promise.resolve();
  const status = () => mode;

  function config(client: AgentClient) {
    if (closed || mode === 'off') throw new Error('Enable MCP for this session first.');
    const args = [options.bridge, file];
    if (client === 'codex') return `[mcp_servers.notes_app]\ncommand = "node"\nargs = ${JSON.stringify(args)}\n`;
    if (client === 'claude') return JSON.stringify({ mcpServers: { notes_app: { type: 'stdio', command: 'node', args } } }, null, 2);
    throw new Error('Unknown client.');
  }

  // The scanner skips symlinks but an entry could have been replaced since listing.
  async function checkLocation(path: WsPath) {
    const absolute = join(root, path);
    if ((await realpath(absolute)).normalize('NFC') !== absolute.normalize('NFC')) {
      throw new ToolError('Choose a path without symbolic links.');
    }
  }

  const checks = new Map<string, (clean: boolean) => void>();
  let generation = 0;
  const draftTimeout = 3000;
  function checkDrafts(paths: WsPath[]) {
    return new Promise<boolean>((resolve) => {
      const id = randomUUID();
      const timer = setTimeout(() => finish(false), draftTimeout);
      function finish(clean: boolean) {
        clearTimeout(timer);
        checks.delete(id);
        resolve(clean);
      }
      checks.set(id, finish);
      options.check(id, paths);
    });
  }

  function writable(path: WsPath) {
    if (/(^|\/)(agents(\.override)?|claude(\.local)?|gemini)\.md$/i.test(path)) {
      throw new ToolError('Agent instructions cannot be modified through MCP.');
    }
  }

  async function existing(path: string) {
    const entry = scanner.list().find((s) => s.kind === 'file' && s.path === path);
    if (!entry || !agentDocument(path)) throw new ToolError('Choose a document from list_documents.');
    await checkLocation(entry.path);
    return entry;
  }

  async function existingImage(path: string) {
    const entry = scanner.list().find((s) => s.kind === 'file' && s.path === path);
    if (!entry || !agentPath(path) || !/\.(png|jpe?g|gif|webp|avif|svg)$/i.test(path)) throw new ToolError('Choose an existing image file for the info box.');
    await checkLocation(entry.path);
    return entry;
  }

  /** A wiki article's text, with every link and the image checked to exist. */
  async function composeArticle(spec: ArticleInput) {
    const target = await destination(spec.path, /\.(md|markdown)$/i);
    const keys = new Set<string>();
    for (const fact of spec.facts ?? []) {
      const key = factKey(fact.label);
      if (!key || isHeaderKey(key)) throw new ToolError(`Rename the fact "${fact.label}": use summary, aliases, tags or image for that.`);
      if (keys.has(key)) throw new ToolError(`Give each fact a different label ("${fact.label}" repeats).`);
      keys.add(key);
    }
    const href = (to: WsPath) => linkText(target, to, './target', false);
    const named = (p: WsPath) => p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    const links = async (list: readonly { path: string; label?: string; summary?: string }[] = []) => {
      const seen = new Set<string>();
      return Promise.all(list.map(async (l) => {
        const to = (await existing(l.path)).path;
        if (seen.has(to)) throw new ToolError('Link each note only once per list.');
        seen.add(to);
        return { label: l.label ?? named(to), href: href(to), summary: l.summary };
      }));
    };
    const text = articleMarkdown({
      ...spec,
      image: spec.image ? href((await existingImage(spec.image)).path) : undefined,
      seeAlso: await links(spec.seeAlso),
      sources: await links(spec.sources),
    });
    if (text.length > 32768) throw new ToolError('Shorten the article or split it into linked articles.');
    return { target, text };
  }

  async function destination(path: string, extension: RegExp) {
    if (!agentDocument(path) || !extension.test(path) || toWsPath(path) !== path) {
      throw new ToolError('Use a visible workspace-relative path with the correct file extension.');
    }
    const target = toWsPath(path);
    writable(target);
    const parent = wsDirname(target);
    if (parent && !scanner.list().some((s) => s.kind === 'dir' && s.path === parent)) {
      throw new ToolError('Choose an existing folder.');
    }
    await checkLocation(parent);
    return target;
  }

  async function load(path: string, revision?: string, entry?: FileStat) {
    entry ??= await existing(path);
    if (entry.size > behavior('textSizeLimitBytes')) throw new ToolError('Document exceeds the edit limit.');
    const read = await writePath.readText(entry.path);
    if (!read.ok || read.content.readOnly || !read.content.contentHash) throw new ToolError('Document unavailable for editing.');
    if (revision !== undefined && read.content.contentHash !== revision) throw new ToolError('Document changed. Read it again before editing.');
    return read.content;
  }

  async function run(tool: ToolName, args: unknown) {
    const started = generation;
    await scanner.listed;
    if (closed || mode === 'off' || started !== generation) throw new ToolError('Sharing ended.');
    if (tool === 'notes_discover') return discover(parse(tools.notes_discover, args), mode);
    const { action, input = {} } = parse(tools[tool], args);
    if (!Object.hasOwn(actions, action)) throw new ToolError('Unknown action. Use notes_discover.');
    const name = action as Action;
    const writing = actions[name].permission !== 'read';
    if (writing !== (tool === 'notes_write')) throw new ToolError('Use the tool specified by notes_discover.');
    if (!allowed(mode, name)) throw new ToolError('Action disabled. Check Agent access in Notes App Settings.');

    async function prepare(paths: WsPath[]) {
      if (closed || generation !== started || !await checkDrafts(paths)) {
        throw new ToolError('Cannot verify clean editors. Resolve pending edits and try again.');
      }
      if (closed || generation !== started || !allowed(mode, name)) throw new ToolError('Permission changed.');
    }

    async function save(path: WsPath, content: string, previous?: TextFileContent) {
      writable(path);
      if (Buffer.byteLength(content) + (previous?.bom ? 3 : 0) > behavior('textSizeLimitBytes')) {
        throw new ToolError('Result exceeds the editable size limit.');
      }
      await prepare([path]);
      const result = previous ? await writePath.writeText({
        path, text: content, bom: previous.bom, expectedHash: previous.contentHash,
        expectedMtimeMs: previous.mtimeMs, source: 'rewrite',
      }) : await writePath.createFile(path, content);
      if (!result.ok) throw new ToolError(result.reason === 'conflict' || result.reason === 'exists'
        ? 'Destination exists or changed. Read it again.' : 'Could not save this document.');
      options.saved(path, !previous);
      return { path, revision: result.contentHash };
    }

    switch (name) {
      case 'get_workspace':
        parse(actions[name], input);
        return { name: info.label, activeDocument: active, mode, canCreatePage: allowed(mode, 'create_page') };
      case 'list_documents': {
        const { offset = 0 } = parse(actions[name], input);
        const entries = scanner.list().filter((s) => s.kind === 'dir' ? agentPath(s.path) : agentDocument(s.path))
          .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
        return {
          entries: entries.slice(offset, offset + PAGE_SIZE).map(({ path, kind }) => ({ path, kind })),
          nextOffset: offset + PAGE_SIZE < entries.length ? offset + PAGE_SIZE : null,
        };
      }
      case 'search_workspace': {
        const { query } = parse(actions[name], input);
        if (!text) throw new ToolError('Search is unavailable.');
        return text.searchDocuments(query, 30);
      }
      case 'outline': {
        const { path, offset = 0, revision } = parse(actions[name], input);
        if (offset && !revision) throw new ToolError('Provide the revision from the first chunk.');
        const c = await load(path, revision);
        return { path, revision: c.contentHash, ...await outline(c.path, c.text, offset, PAGE_SIZE) };
      }
      case 'build_context_bundle': {
        const { scope, exclude, includeNeighbours } = parse(actions[name], input);
        options.startBackground();
        const entries = scanner.list();
        const files = entries.filter(entry => entry.kind === 'file');
        const docs = new Map(files.filter(entry => agentDocument(entry.path)).map(entry => [entry.path, entry]));
        const document = (path: string) => {
          const entry = docs.get(path as WsPath);
          if (!entry) throw new ToolError('Choose a document from list_documents.');
          return entry.path;
        };
        let selected: BundleScope;
        if (scope.kind === 'folder') {
          if (scope.path && (!agentPath(scope.path) || !entries.some(e => e.kind === 'dir' && e.path === scope.path))) {
            throw new ToolError('Choose a folder from list_documents.');
          }
          selected = { kind: 'folder', path: toWsPath(scope.path) };
        } else if (scope.kind === 'board') {
          selected = { ...scope, path: document(scope.path) };
          if (!/\.(page|canvas)$/i.test(selected.path) || exclude?.includes(scope.path)) throw new ToolError('Select an included Page or Canvas.');
        } else selected = { kind: 'files', paths: scope.paths.map(document) };

        // The clipboard preview may exceed its budget. MCP must fit a bounded
        // reply and must never ask the renderer for unsaved text.
        const narrow = () => new ToolError('Bundle too large. Select fewer files or set includeNeighbours to false.');
        let remaining = 8 * 1024 * 1024;
        let reads = 0;
        const bundle = await buildBundle({
          scope: selected, unsaved: {},
          ...(exclude ? { exclude: exclude.map(document) } : {}),
          ...(includeNeighbours !== undefined ? { includeNeighbours } : {}),
        }, {
          files: () => files.map(entry => entry.path),
          allowPath: path => docs.has(path),
          workspaceLabel: info.label, caseInsensitive: options.caseInsensitive,
          maxBytes: behavior('bundleMaxBytes'),
          incoming: path => options.refs.incoming(path),
          outgoing: path => options.refs.outgoing(path),
          read: async path => {
            if (closed || generation !== started) throw new ToolError('Sharing ended.');
            const entry = docs.get(path);
            if (!entry || entry.size > behavior('textSizeLimitBytes')) return null;
            if (++reads > 512 || entry.size > remaining) throw narrow();
            await checkLocation(path);
            const result = await writePath.readText(path);
            if (!result.ok || result.content.readOnly || !result.content.contentHash) return null;
            remaining -= Buffer.byteLength(result.content.text);
            if (remaining < 0) throw narrow();
            return result.content.text;
          },
        });
        if (closed || generation !== started) throw new ToolError('Sharing ended.');
        if (bundle.overBudget || JSON.stringify({ result: bundle }).length > 1024 * 1024) throw narrow();
        return bundle;
      }
      case 'read_document': {
        const { path, offset = 0, endOffset, revision } = parse(actions[name], input);
        if (offset && !revision) throw new ToolError('Provide the revision from the first chunk.');
        const entry = await existing(path);
        if (entry.size > behavior('textSizeLimitBytes')) {
          if (offset || endOffset !== undefined || revision) throw new ToolError('Document exceeds the edit limit.');
          const preview = await writePath.readPreview(entry.path, 64 * 1024);
          if (!preview.ok) throw new ToolError('Could not read the preview.');
          return { path, text: preview.text, truncated: preview.truncated, readOnly: true };
        }
        const c = await load(path, revision, entry);
        const stop = endOffset ?? c.text.length;
        if (stop < offset || stop > c.text.length) throw new ToolError('Choose a range within the document.');
        const splitsPair = (at: number) => /[\uDC00-\uDFFF]/.test(c.text[at] ?? '');
        if (splitsPair(offset) || splitsPair(stop)) {
          throw new ToolError('Choose offsets at Unicode character boundaries.');
        }
        let end = Math.min(stop, offset + 32768);
        if (splitsPair(end)) end--;
        const truncated = end < stop;
        const lanes = isTaskBoard(c.path, c.text) ? parseKanban(c.text).lanes.slice(0, PAGE_SIZE)
          .map((l, index) => ({ index, title: l.title.slice(0, 200), complete: l.complete })) : undefined;
        return { path, text: c.text.slice(offset, end), revision: c.contentHash, truncated, nextOffset: truncated ? end : null, lanes };
      }
      case 'links': {
        const { path, offset = 0 } = parse(actions[name], input);
        const entry = await existing(path);
        const [incoming, outgoing] = await Promise.all([options.refs.incoming(entry.path), options.refs.outgoing(entry.path)]);
        const links = [
          ...incoming.filter((r) => agentDocument(r.source)).map((r) => ({ direction: 'in', path: r.source, kind: r.kind })),
          ...outgoing.filter((r) => !r.target || agentDocument(r.target)).map((r) => ({
            direction: 'out', path: r.target, kind: r.kind, status: r.status, raw: r.raw.slice(0, 512),
          })),
        ];
        return { links: links.slice(offset, offset + PAGE_SIZE), nextOffset: offset + PAGE_SIZE < links.length ? offset + PAGE_SIZE : null };
      }
      case 'preview_wiki':
      case 'create_wiki': {
        const { path, title, intro, items } = parse(actions[name], input);
        const target = await destination(path, /\.(md|markdown)$/i);
        const verified = await Promise.all(items.map(async (item) => ({ ...item, path: (await existing(item.path)).path })));
        const content = wikiIndex(target, title, intro, verified);
        return name === 'preview_wiki' ? { path, text: content } : save(target, content);
      }
      case 'preview_article':
      case 'create_article': {
        const { target, text } = await composeArticle(parse(actions[name], input));
        return name === 'preview_article' ? { path: target, text, opensAs: 'article' } : { ...await save(target, text), opensAs: 'article' };
      }
      case 'draft_note': {
        const { path, title, summary, sections, sources = [] } = parse(actions[name], input);
        const target = await destination(path, /\.(md|markdown|mdx)$/i);
        const items = await Promise.all(sources.map(async (file) => ({ path: (await existing(file)).path, section: 'Sources' })));
        const body = [summary, ...sections.map((s) => '## ' + s.heading + '\n\n' + s.body)].filter(Boolean).join('\n\n');
        const text = wikiIndex(target, title, body, items);
        if (text.length > 32768) throw new ToolError('Shorten the draft or split it into linked notes.');
        return { path, text };
      }
      case 'create_note': {
        const { path, text } = parse(actions[name], input);
        const target = await destination(path, /\.(md|markdown|mdx)$/i);
        checkNote(target, text);
        return save(target, text);
      }
      case 'edit_note': {
        const { path, revision, text, match } = parse(actions[name], input);
        const c = await load(path, revision);
        checkNote(c.path, c.text);
        const content = editNote(c.text, text, match);
        checkNote(c.path, content);
        return save(c.path, content, c);
      }
      case 'create_page': {
        const { path, text } = parse(actions[name], input);
        const target = await destination(path, /\.page$/i);
        return save(target, editSpatial(target, '', text ? [{ op: 'add_text', id: randomUUID(), x: 40, y: 40, text }] : []));
      }
      case 'create_canvas':
      case 'edit_spatial': {
        const spec = name === 'create_canvas' ? { ...parse(actions.create_canvas, input), revision: undefined } : parse(actions.edit_spatial, input);
        const c = spec.revision ? await load(spec.path, spec.revision) : undefined;
        const path = c?.path ?? await destination(spec.path, /\.canvas$/i);
        for (const op of spec.operations ?? []) {
          if (op.op === 'add_file') await existing(op.file);
        }
        return save(path, editSpatial(path, c?.text ?? '', spec.operations ?? []), c);
      }
      case 'add_task': {
        const { source, sourceRevision, anchor, board, boardRevision, lane, title } = parse(actions[name], input);
        const note = await load(source, sourceRevision);
        checkAnchor(note.path, note.text, anchor);
        const prior = boardRevision ? await load(board, boardRevision) : null;
        const target = prior?.path ?? await destination(board, /\.kanban$/i);
        writable(target);
        const result = await options.ops.addTask({
          source: note.path, board: target, anchor, lane, title,
          version: prior ? { mtimeMs: prior.mtimeMs, hash: prior.contentHash! } : null,
        }, async () => {
          // The operation may have waited behind a move or undo.
          await load(source, sourceRevision);
          await prepare([note.path, target]);
        });
        if (!result.ok) throw new ToolError(result.reason === 'error' && result.message && !result.message.includes(root)
          ? result.message : 'Could not add task. Check the board and source revisions.');
        options.saved(target, !prior);
        return { task: result.task, operationId: result.operation.id };
      }
    }
  }

  // Serialize competing Settings panes and shutdown. A folder switch revokes access immediately.
  function setMode(next: AgentMode) {
    const operation = pending.then(async () => {
      if (closed && next !== 'off') throw new Error('Workspace closed.');
      if (mode !== next) {
        generation++;
        for (const finish of checks.values()) finish(false);
      }
      if (next === 'off') {
        mode = 'off';
        await stop?.();
        stop = undefined;
      } else if (next === 'read' || next === 'create' || next === 'edit') {
        stop ??= await listen(file, run);
        mode = next;
      } else throw new Error('Unknown access mode.');
      if (!closed) options.changed(status());
    });
    pending = operation.catch(() => {});
    return operation.then(status);
  }

  return {
    status, setMode, config,
    checked(id: string, clean: boolean) {
      checks.get(id)?.(clean === true);
    },
    setActive(path: WsPath | null) {
      active = typeof path === 'string' && agentDocument(path) ? path : null;
    },
    async close() {
      closed = true;
      await setMode('off');
    },
  };
}
