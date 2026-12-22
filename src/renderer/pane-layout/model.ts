import type { Layout, LayoutCommand, LayoutNode, PaneNode, SplitEdge, SplitNode, Tab, TabContent } from '../../contracts/pane-layout';
import type { WsPath } from '../../contracts/paths';
import { type Look, LOOKS, type ViewMode } from '../../contracts/view-renderers';

/**
 * The pane-layout model: plain data and pure commands, so every layout change
 * is testable without React. A command returns a new layout and leaves
 * untouched nodes as the same objects.
 */
export type NewId = () => string;

export function emptyLayout(newId: NewId): Layout {
  const pane: PaneNode = { type: 'pane', id: newId(), tabs: [], active: null };
  return { root: pane, activePane: pane.id, zen: false };
}

/** Panes in reading order: left to right, top to bottom. */
export function panesOf(node: LayoutNode): PaneNode[] {
  return node.type === 'pane' ? [node] : node.children.flatMap(panesOf);
}

export function findPane(layout: Layout, id: string): PaneNode | undefined {
  return panesOf(layout.root).find((p) => p.id === id);
}

export function activeTab(pane: PaneNode | undefined): Tab | undefined {
  return pane?.tabs.find((t) => t.id === pane.active);
}

export function sameContent(a: TabContent, b: TabContent): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'file' && b.type === 'file') return a.path === b.path && a.view === b.view;
  if (a.type === 'history' && b.type === 'history') return a.path === b.path;
  if (a.type === 'terminal' && b.type === 'terminal') return a.id === b.id;
  if (a.type === 'newTab' && b.type === 'newTab') return a.id === b.id;
  return true;
}

/** A copy of a tab's content for a split: a terminal gets a shell of its own (Phase 7 decision 2), and a new tab gets a fresh id. */
const copyContent = (c: TabContent, newId: NewId): TabContent =>
  c.type === 'terminal' ? { type: 'terminal', id: newId() }
  : c.type === 'newTab' ? { type: 'newTab', id: newId() }
  : c;

const pathOf = (c: TabContent): WsPath | null => (c.type === 'file' || c.type === 'history' ? c.path : null);
const within = (path: WsPath, root: WsPath) => path === root || path.startsWith(`${root}/`);

/** Every file path a tab shows, once each. */
export function filePaths(layout: Layout): WsPath[] {
  const out = new Set<WsPath>();
  for (const p of panesOf(layout.root)) for (const t of p.tabs) if (t.content.type === 'file') out.add(t.content.path);
  return [...out];
}

/* ------------------------------------------------------------- tree edits */

function mapPanes(node: LayoutNode, fn: (p: PaneNode) => PaneNode): LayoutNode {
  if (node.type === 'pane') return fn(node);
  let changed = false;
  const children = node.children.map((c) => {
    const next = mapPanes(c, fn);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...node, children } : node;
}

function replaceNode(node: LayoutNode, id: string, fn: (n: LayoutNode) => LayoutNode): LayoutNode {
  if (node.id === id) return fn(node);
  if (node.type === 'pane') return node;
  let changed = false;
  const children = node.children.map((c) => {
    const next = replaceNode(c, id, fn);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...node, children } : node;
}

function parentOf(node: LayoutNode, id: string): SplitNode | null {
  if (node.type === 'pane') return null;
  for (const c of node.children) {
    if (c.id === id) return node;
    const found = parentOf(c, id);
    if (found) return found;
  }
  return null;
}

/** Drops empty panes and collapses splits left with one child; null when no pane has tabs. */
function prune(node: LayoutNode): LayoutNode | null {
  if (node.type === 'pane') return node.tabs.length === 0 ? null : node;
  const kept: { node: LayoutNode; size: number }[] = [];
  node.children.forEach((c, i) => {
    const next = prune(c);
    if (next) kept.push({ node: next, size: node.sizes[i] ?? 0 });
  });
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0]!.node;
  const total = kept.reduce((s, k) => s + k.size, 0) || 1;
  const same = kept.length === node.children.length && kept.every((k, i) => k.node === node.children[i]);
  return same ? node : { ...node, children: kept.map((k) => k.node), sizes: kept.map((k) => k.size / total) };
}

/**
 * After a removal: empty panes go, and with them any split left with one
 * child. With no tab left anywhere, one empty pane stays. When the active pane
 * went, the pane before it in reading order (or the first) becomes active.
 */
function settle(layout: Layout, root: LayoutNode, activePane: string): Layout {
  const before = panesOf(root);
  const empty = before.find((p) => p.id === activePane) ?? before[0]!;
  const next = prune(root) ?? { ...empty, tabs: [], active: null };
  const after = new Set(panesOf(next).map((p) => p.id));
  let active = activePane;
  if (!after.has(active)) {
    const i = before.findIndex((p) => p.id === activePane);
    active = before.slice(0, Math.max(i, 0)).reverse().find((p) => after.has(p.id))?.id ?? panesOf(next)[0]!.id;
  }
  return next === layout.root && active === layout.activePane ? layout : { ...layout, root: next, activePane: active };
}

function withoutTab(pane: PaneNode, tabId: string): PaneNode {
  const i = pane.tabs.findIndex((t) => t.id === tabId);
  if (i < 0) return pane;
  const tabs = pane.tabs.filter((t) => t.id !== tabId);
  const active = pane.active !== tabId ? pane.active : (tabs[Math.min(i, tabs.length - 1)]?.id ?? null);
  return { ...pane, tabs, active };
}

function withTab(pane: PaneNode, tab: Tab, index?: number): PaneNode {
  const at = index ?? (pane.active ? pane.tabs.findIndex((t) => t.id === pane.active) + 1 : pane.tabs.length);
  const tabs = [...pane.tabs];
  tabs.splice(Math.max(0, Math.min(at, tabs.length)), 0, tab);
  return { ...pane, tabs, active: tab.id };
}

function paneWithTab(layout: Layout, tabId: string): PaneNode | undefined {
  return panesOf(layout.root).find((p) => p.tabs.some((t) => t.id === tabId));
}

/* ---------------------------------------------------------------- commands */

export function applyLayout(layout: Layout, command: LayoutCommand, newId: NewId): Layout {
  switch (command.type) {
    case 'open': {
      const target = findPane(layout, command.pane ?? layout.activePane) ?? panesOf(layout.root)[0]!;
      const existing = target.tabs.find((t) => sameContent(t.content, command.content));
      if (existing) {
        return { ...layout, root: replaceNode(layout.root, target.id, () => ({ ...target, active: existing.id })), activePane: target.id };
      }
      const fresh: Tab = { id: newId(), content: command.content };
      const current = activeTab(target);
      const next =
        command.content.type === 'newTab'
          ? withTab(target, fresh, target.tabs.length)
          : current?.content.type === 'newTab'
            ? { ...target, tabs: target.tabs.map((t) => (t.id === current.id ? fresh : t)), active: fresh.id }
            : withTab(target, fresh);
      return { ...layout, root: replaceNode(layout.root, target.id, () => next), activePane: target.id };
    }
    case 'activate': {
      const pane = findPane(layout, command.pane);
      if (!pane?.tabs.some((t) => t.id === command.tab)) return layout;
      if (pane.active === command.tab && layout.activePane === pane.id) return layout;
      return { ...layout, root: replaceNode(layout.root, pane.id, () => ({ ...pane, active: command.tab })), activePane: pane.id };
    }
    case 'replace': {
      const pane = findPane(layout, command.pane);
      const i = pane ? pane.tabs.findIndex((t) => t.id === command.tab) : -1;
      if (!pane || i < 0) return layout;
      const tabs = [...pane.tabs];
      tabs[i] = command.with;
      const active = pane.active === command.tab ? command.with.id : pane.active;
      return { ...layout, root: replaceNode(layout.root, pane.id, () => ({ ...pane, tabs, active })), activePane: pane.id };
    }
    case 'focus':
      return findPane(layout, command.pane) && layout.activePane !== command.pane ? { ...layout, activePane: command.pane } : layout;
    case 'close': {
      const pane = findPane(layout, command.pane);
      if (!pane) return layout;
      return settle(layout, replaceNode(layout.root, pane.id, () => withoutTab(pane, command.tab)), layout.activePane);
    }
    case 'move': {
      const from = paneWithTab(layout, command.tab);
      const to = findPane(layout, command.toPane);
      if (!from || !to) return layout;
      const tab = from.tabs.find((t) => t.id === command.tab)!;
      if (from.id === to.id) {
        const others = to.tabs.filter((t) => t.id !== tab.id);
        const index = Math.max(0, Math.min(command.index ?? others.length, others.length));
        return { ...layout, root: replaceNode(layout.root, to.id, () => ({ ...to, tabs: [...others.slice(0, index), tab, ...others.slice(index)], active: tab.id })), activePane: to.id };
      }
      const twin = to.tabs.find((t) => sameContent(t.content, tab.content));
      let root = replaceNode(layout.root, from.id, () => withoutTab(from, tab.id));
      root = replaceNode(root, to.id, (n) => (twin ? { ...(n as PaneNode), active: twin.id } : withTab(n as PaneNode, tab, command.index)));
      return settle(layout, root, to.id);
    }
    case 'split': {
      const pane = findPane(layout, command.pane);
      if (!pane) return layout;
      const source = command.tab ? paneWithTab(layout, command.tab) : pane;
      const tab = command.tab ? source?.tabs.find((t) => t.id === command.tab) : activeTab(pane);
      // Splitting a pane by dragging out its only tab would leave nothing behind.
      if (command.tab && source?.id === pane.id && pane.tabs.length === 1) return layout;
      const moved: Tab | undefined = command.content && !command.tab ? { id: newId(), content: command.content } : tab && (command.tab ? tab : { id: newId(), content: copyContent(tab.content, newId) });
      const fresh: PaneNode = { type: 'pane', id: newId(), tabs: moved ? [moved] : [], active: moved?.id ?? null };
      let root = command.tab && source && tab ? replaceNode(layout.root, source.id, () => withoutTab(source, tab.id)) : layout.root;
      const direction = command.edge === 'left' || command.edge === 'right' ? 'row' : 'column';
      const before = command.edge === 'left' || command.edge === 'top';
      const parent = parentOf(root, pane.id);
      if (parent && parent.direction === direction) {
        root = replaceNode(root, parent.id, (n) => {
          const s = n as SplitNode;
          const i = s.children.findIndex((c) => c.id === pane.id);
          const half = (s.sizes[i] ?? 0) / 2;
          const children = [...s.children];
          const sizes = [...s.sizes];
          children.splice(before ? i : i + 1, 0, fresh);
          sizes.splice(i, 1, half, half);
          return { ...s, children, sizes };
        });
      } else {
        root = replaceNode(root, pane.id, (n) => ({ type: 'split', id: newId(), direction, children: before ? [fresh, n] : [n, fresh], sizes: [0.5, 0.5] }));
      }
      return settle(layout, root, fresh.id);
    }
    case 'resize': {
      const total = command.sizes.reduce((s, v) => s + Math.max(0, v), 0);
      if (!(total > 0)) return layout;
      return {
        ...layout,
        root: replaceNode(layout.root, command.split, (n) => (n.type === 'split' && n.children.length === command.sizes.length ? { ...n, sizes: command.sizes.map((v) => Math.max(0, v) / total) } : n)),
      };
    }
    case 'setView': {
      const pane = findPane(layout, command.pane);
      if (!pane) return layout;
      return {
        ...layout,
        root: replaceNode(layout.root, pane.id, () => ({
          ...pane,
          tabs: pane.tabs.map((t) => (t.id === command.tab && t.content.type === 'file' ? { ...t, content: { ...t.content, view: command.view } } : t)),
        })),
      };
    }
    case 'toggleZen':
      return { ...layout, zen: !layout.zen };
    case 'retarget': {
      const { from, to } = command;
      const root = mapPanes(layout.root, (p) => {
        let changed = false;
        const tabs = p.tabs.map((t) => {
          const path = pathOf(t.content);
          if (!path || !within(path, from)) return t;
          changed = true;
          return { ...t, content: { ...t.content, path: (to + path.slice(from.length)) as WsPath } as TabContent };
        });
        return changed ? { ...p, tabs } : p;
      });
      return root === layout.root ? layout : { ...layout, root };
    }
    case 'closePaths': {
      const gone = (c: TabContent) => {
        const path = pathOf(c);
        return path !== null && command.paths.some((p) => within(path, p));
      };
      const root = mapPanes(layout.root, (p) => (p.tabs.some((t) => gone(t.content)) ? p.tabs.filter((t) => gone(t.content)).reduce((acc, t) => withoutTab(acc, t.id), p) : p));
      return root === layout.root ? layout : settle(layout, root, layout.activePane);
    }
  }
}

/* --------------------------------------------------------- session restore */

const VIEWS = new Set<ViewMode>(['markdown', 'rich', 'web', 'code', 'media', 'board', 'page', 'kanban', ...(Object.keys(LOOKS) as Look[])]);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function validContent(v: unknown): TabContent | null {
  if (!isRecord(v)) return null;
  switch (v.type) {
    case 'file':
      return typeof v.path === 'string' && VIEWS.has(v.view as ViewMode) ? { type: 'file', path: v.path as WsPath, view: v.view as ViewMode } : null;
    case 'history':
      return typeof v.path === 'string' ? { type: 'history', path: v.path as WsPath } : null;
    case 'deletedFiles':
    case 'brokenReferences':
    case 'settings':
    case 'search':
      return { type: v.type };
    case 'terminal':
      return typeof v.id === 'string' && v.id ? { type: 'terminal', id: v.id } : null;
    case 'newTab':
      return typeof v.id === 'string' && v.id ? { type: 'newTab', id: v.id } : null;
    default:
      return null;
  }
}

function validNode(v: unknown): LayoutNode | null {
  if (!isRecord(v) || typeof v.id !== 'string') return null;
  if (v.type === 'pane') {
    const tabs = (Array.isArray(v.tabs) ? v.tabs : []).flatMap((t): Tab[] => {
      const content = isRecord(t) && typeof t.id === 'string' ? validContent(t.content) : null;
      return content ? [{ id: (t as { id: string }).id, content }] : [];
    });
    const active = tabs.some((t) => t.id === v.active) ? (v.active as string) : (tabs[0]?.id ?? null);
    return { type: 'pane', id: v.id, tabs, active };
  }
  if (v.type === 'split' && (v.direction === 'row' || v.direction === 'column') && Array.isArray(v.children) && Array.isArray(v.sizes)) {
    const sizes = v.sizes as unknown[];
    const pairs = v.children.map((c, i) => ({ node: validNode(c), size: Number(sizes[i]) }));
    const kept = pairs.filter((p): p is { node: LayoutNode; size: number } => p.node !== null && Number.isFinite(p.size) && p.size > 0);
    if (kept.length === 0) return null;
    if (kept.length === 1) return kept[0]!.node;
    const total = kept.reduce((s, p) => s + p.size, 0);
    return { type: 'split', id: v.id, direction: v.direction, children: kept.map((p) => p.node), sizes: kept.map((p) => p.size / total) };
  }
  return null;
}

/**
 * A saved layout, checked and repaired; null when nothing usable is left.
 * `viewFor` repairs a file tab's view the file can no longer show (a `.txt`
 * saved in Rich before Phase 8 decision 6), keeping the tab.
 */
export function restoreLayout(value: unknown, viewFor?: (path: WsPath, view: ViewMode) => ViewMode): Layout | null {
  if (!isRecord(value)) return null;
  const valid = validNode(value.root);
  if (!valid) return null;
  const root = viewFor
    ? mapPanes(valid, (p) => {
        const tabs = p.tabs.map((t) => {
          if (t.content.type !== 'file') return t;
          const view = viewFor(t.content.path, t.content.view);
          return view === t.content.view ? t : { ...t, content: { ...t.content, view } };
        });
        return tabs.some((t, i) => t !== p.tabs[i]) ? { ...p, tabs } : p;
      })
    : valid;
  const panes = panesOf(root);
  const activePane = panes.some((p) => p.id === value.activePane) ? (value.activePane as string) : panes[0]!.id;
  return { root, activePane, zen: value.zen === true };
}

/** The edge of a pane a drop at (x, y) splits (fractions of the pane's box), or null in its centre. */
export function dropEdge(x: number, y: number, band: number): SplitEdge | null {
  const d: [SplitEdge, number][] = [
    ['left', x],
    ['right', 1 - x],
    ['top', y],
    ['bottom', 1 - y],
  ];
  const [edge, dist] = d.reduce((a, b) => (b[1] < a[1] ? b : a));
  return dist < band ? edge : null;
}
