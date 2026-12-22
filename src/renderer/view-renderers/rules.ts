import type { WsPath } from '../../contracts/paths';
import type { ViewMode } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';
import { isObsidianKanbanMarkdown } from '../../shared/kanban-format';
import { extensionOf } from '../../shared/mime';
import { viewRuleFor } from '../../shared/file-kind/views';
export { viewRuleFor };

/** Views that read the file's text through its buffer, so the pane holds the buffer while the tab is open. */
export function needsBuffer(path: WsPath | string, view: ViewMode): boolean {
  if (view === 'code' || view === 'markdown' || view === 'rich' || view === 'board' || view === 'page' || view === 'kanban' || view === 'reader' || view === 'article') return true;
  // Keep the source draft available to the live preview and on return to Code.
  if (view === 'web') return fileKindOf(path) === 'html';
  if (view !== 'media') return false;
  const kind = fileKindOf(path);
  const ext = extensionOf(path) ?? '';
  const rule = viewRuleFor(path);
  return kind === 'csv' || kind === 'notebook' || kind === 'diagram' || kind === 'data' || ext === 'svg' || (rule.default === 'code' && rule.allowed.includes('media'));
}

/**
 * Views switchable for `path`, accounting for loaded text: `.md` notes only
 * offer Kanban when they carry Obsidian `kanban-plugin:` frontmatter (or are
 * already open in Kanban view). Article sits between Markdown and Text.
 */
export function allowedViewsFor(path: WsPath | string, text?: string, currentView?: ViewMode): readonly ViewMode[] {
  const { allowed } = viewRuleFor(path);
  if (fileKindOf(path) === 'note' && (currentView === 'kanban' || (text !== undefined && isObsidianKanbanMarkdown(text)))) {
    return ['kanban', ...allowed.filter((v) => v !== 'article' && v !== 'reader')];
  }
  return allowed;
}

/** Raw source views with a second editor if Monaco fails to paint. */
export function hasSourceBackup(path: string): boolean {
  const kind = fileKindOf(path);
  return kind === 'note' || kind === 'html' || viewRuleFor(path).default === 'code';
}

export const VIEW_LABELS: Record<ViewMode, string> = {
  markdown: 'Markdown',
  rich: 'Rich',
  web: 'Web',
  code: 'Code',
  media: 'Preview',
  board: 'Board',
  page: 'Page',
  kanban: 'Kanban',
  reader: 'Reader',
  article: 'Article',
};

/** Pane-header button label for `view` on `path` (`Text` for raw `.md`, `Code` elsewhere). */
export function viewLabelFor(path: WsPath | string, view: ViewMode): string {
  if (view === 'code' && fileKindOf(path) === 'note') return 'Text';
  return VIEW_LABELS[view];
}
