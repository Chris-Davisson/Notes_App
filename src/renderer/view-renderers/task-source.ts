import type { TaskAnchor } from '../../contracts/operation-stack';
import type { Tab } from '../../contracts/pane-layout';
import type { WsPath } from '../../contracts/paths';
import { sourceAnchor } from '../../shared/kanban-format/tasks';
import { requestReveal } from './reveal';

export interface TaskSource {
  path: WsPath;
  anchor: TaskAnchor;
  excerpt: string;
}

/** The owning editor reads its own selection before the dialog takes focus. */
const selections = new Map<string, () => TaskSource>();

export function registerTaskSource(tab: string, get: () => TaskSource): () => void {
  selections.set(tab, get);
  return () => { if (selections.get(tab) === get) selections.delete(tab); };
}

export function canMakeTask(tab?: Tab) {
  const content = tab?.content;
  return content?.type === 'file' && (content.view === 'page' ||
    (content.view === 'markdown' && /\.(md|mdx|markdown)$/i.test(content.path)));
}

export function taskSource(tab: Tab): TaskSource | undefined {
  const source = selections.get(tab.id)?.();
  if (canMakeTask(tab) && tab.content.type === 'file' && source?.path === tab.content.path) return source;
}

export function revealTaskSource(path: WsPath, raw: string) {
  const anchor = sourceAnchor(raw);
  if (anchor?.kind === 'node') requestReveal(path, { target: anchor, text: '', line: 1, ranges: [] });
  if (anchor?.kind === 'line') requestReveal(path, { text: '', line: anchor.line, ranges: [] });
}
