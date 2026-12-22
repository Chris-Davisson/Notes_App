import type { BundleRequest } from '../../contracts/context-bundler';
import type { WsPath, WsPathKey } from '../../contracts/paths';
import { parseCanvas } from '../../shared/canvas-format';
import { resolveCanvasTarget, resolveLinkTarget, wikiKeys, wikiLookupKey } from '../../shared/references/resolve';
import { scanHtml, scanMarkdown, sourceType, type ScannedRef } from '../../shared/references/scan';
import { toWsPath, wsPathKey } from '../../shared/workspace-path';
import type { BundlerDeps } from '.';

/** A request-local view of file contents and references. Dirty sources replace
 * their disk links in BOTH directions, even when the draft has no links. */
export function bundleSources(request: BundleRequest, deps: BundlerDeps) {
  const key = (p: WsPath) => wsPathKey(p, deps.caseInsensitive);
  const excluded = new Set(request.exclude?.map(key));
  const allowed = (p: WsPath) => !excluded.has(key(p)) && (deps.allowPath?.(p) ?? true);
  const files = deps.files();
  const catalog = new Map(files.map((p) => [key(p), p]));
  const canonical = (p: WsPath) => catalog.get(key(p)) ?? p;
  const drafts = new Map<WsPathKey, string>();
  for (const [path, text] of Object.entries(request.unsaved)) {
    const p = toWsPath(path);
    if (!catalog.has(key(p))) catalog.set(key(p), p);
    if (allowed(p)) drafts.set(key(p), text);
  }

  const read = async (path: WsPath) => {
    if (!allowed(path)) return null;
    const draft = drafts.get(key(path));
    if (draft !== undefined) return { text: draft, unsaved: true };
    const text = await deps.read(canonical(path));
    return text === null ? null : { text, unsaved: false };
  };

  // Resolve against the entire workspace before applying exclusions. Excluding
  // one of two equally named notes must never make an ambiguous link resolve.
  let names: Map<string, WsPath[]> | undefined;
  function wiki(raw: string): WsPath | null {
    if (!names) {
      names = new Map();
      for (const path of catalog.values()) {
        for (const name of wikiKeys(path)) {
          const list = names.get(name);
          if (list) list.push(path);
          else names.set(name, [path]);
        }
      }
    }
    const tail = raw.trim().toLowerCase().replace(/^\/+/, '');
    let candidates = names.get(wikiLookupKey(tail)) ?? [];
    if (tail.includes('/')) {
      candidates = candidates.filter((p) => {
        const full = `/${p.toLowerCase()}`;
        return full.endsWith(`/${tail}`) || full.endsWith(`/${tail}.md`);
      });
    }
    return candidates.length === 1 ? candidates[0]! : null;
  }

  function resolve(source: WsPath, refs: ScannedRef[]): WsPath[] {
    const targets: WsPath[] = [];
    for (const r of refs) {
      const p = r.kind === 'wikiLink' ? wiki(r.raw) : resolveLinkTarget(source, r.raw);
      if (p && catalog.has(key(p)) && allowed(p)) targets.push(canonical(p));
    }
    return targets;
  }

  function cardLinks(source: WsPath, text: string): WsPath[] {
    // Inline HTML tools and fenced code examples are not Markdown links.
    if (/^\s*<(?:!doctype\s+html|html|script|style)\b/i.test(text)) return [];
    return resolve(source, scanMarkdown(text));
  }

  function targets(path: WsPath, text: string): WsPath[] {
    switch (sourceType(path)) {
      case 'markdown': return resolve(path, scanMarkdown(text));
      case 'html': return resolve(path, scanHtml(text));
      case 'canvas': {
        const board = parseCanvas(text, { fileRefs: false });
        if (!board.ok) return [];
        const result: WsPath[] = [];
        for (const node of board.canvas.data.nodes) {
          if (node.type === 'text') result.push(...cardLinks(path, node.text));
          if (node.type !== 'file') continue;
          const target = resolveCanvasTarget(node.file);
          if (target && allowed(target)) result.push(canonical(target));
        }
        return result;
      }
      default: return [];
    }
  }

  const forward = new Map<WsPathKey, WsPath[]>();
  const reverse = new Map<WsPathKey, WsPath[]>();
  if (request.scope.kind !== 'folder' && request.includeNeighbours !== false) {
    for (const [id, text] of drafts) {
      const source = catalog.get(id)!;
      const links = [...new Set(targets(source, text))];
      forward.set(id, links);
      for (const target of links) {
        const incoming = reverse.get(key(target));
        if (incoming) incoming.push(source);
        else reverse.set(key(target), [source]);
      }
    }
  }

  async function outgoing(path: WsPath, text: string): Promise<WsPath[]> {
    const draft = forward.get(key(path));
    if (draft) return draft;
    // A full board also contributes Markdown in text nodes, not just file embeds.
    if (sourceType(path) === 'canvas') return targets(path, text);
    const disk = await deps.outgoing(path);
    return disk.flatMap((r) => r.status === 'ok' && r.target && allowed(r.target) ? [canonical(r.target)] : []);
  }

  async function incoming(path: WsPath): Promise<WsPath[]> {
    const disk = await deps.incoming(path);
    const kept = disk.filter((r) => r.status === 'ok' && !drafts.has(key(r.source)) && allowed(r.source));
    return [...kept.map((r) => canonical(r.source)), ...(reverse.get(key(path)) ?? [])];
  }

  return { files, canonical, allowed, read, outgoing, incoming, cardLinks };
}
