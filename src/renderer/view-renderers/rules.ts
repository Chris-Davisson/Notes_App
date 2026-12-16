import type { WsPath } from '../../contracts/paths';
import type { ViewMode, ViewRule } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';
import { isObsidianKanbanMarkdown } from '../../shared/kanban-format';
import { extensionOf } from '../../shared/mime';

/**
 * Default view by extension (VISION Clarification 3): `.md` → Markdown (live
 * preview), with raw Text (`code`) a click away (and Kanban only for Obsidian
 * `.md` files bearing `kanban-plugin:` frontmatter); `.txt` → plain text
 * (`code`, no Markdown or Rich); `.docx` and `.rtf` → Rich, read and written as
 * Markdown by write-path (`src/main/rich-docs`); `.html` → Live Web;
 * `.canvas` → Whiteboard; tabular, notebooks, diagrams, structured data, 3D
 * meshes, archives, Office docs, SQLite databases, fonts, WASM, media and
 * PDF → Data/Media (`Preview`); code and `.json` → Code/Raw (with `Preview`
 * switchable on `.json` for the interactive tree/GeoJSON explorer).
 */
const NOTE: ViewRule = { default: 'markdown', allowed: ['markdown', 'article', 'code'] };
/** Word documents keep the read-only Office preview as a third view. */
const WORD: ViewRule = { default: 'rich', allowed: ['rich', 'markdown', 'media'] };
const RTF: ViewRule = { default: 'rich', allowed: ['rich', 'markdown'] };
const WEB: ViewRule = { default: 'web', allowed: ['web', 'code'] };
const BOARD: ViewRule = { default: 'board', allowed: ['board', 'page', 'code'] };
const PAGE: ViewRule = { default: 'page', allowed: ['page', 'board', 'code'] };
const KANBAN: ViewRule = { default: 'kanban', allowed: ['kanban', 'markdown', 'code'] };
const MEDIA_TEXT: ViewRule = { default: 'media', allowed: ['media', 'code'] };
const MEDIA: ViewRule = { default: 'media', allowed: ['media'] };
const CODE_WITH_PREVIEW: ViewRule = { default: 'code', allowed: ['code', 'media'] };
const CODE: ViewRule = { default: 'code', allowed: ['code'] };

const JSON_PREVIEW_EXTS = new Set(['json', 'har', 'webmanifest']);
const TEXT_MODEL_EXTS = new Set(['obj', 'ply']);

export function viewRuleFor(path: WsPath | string): ViewRule {
  const kind = fileKindOf(path);
  const ext = extensionOf(path) ?? '';
  if (kind === 'note') return NOTE;
  if (ext === 'txt') return CODE;
  if (ext === 'docx') return WORD;
  if (ext === 'rtf') return RTF;
  if (kind === 'html') return WEB;
  if (kind === 'board') return BOARD;
  if (kind === 'page') return PAGE;
  if (kind === 'kanban') return KANBAN;
  if (kind === 'csv' || kind === 'notebook' || kind === 'diagram' || kind === 'data' || ext === 'svg') return MEDIA_TEXT;
  if (kind === 'model3d') return TEXT_MODEL_EXTS.has(ext) ? MEDIA_TEXT : MEDIA;
  if (JSON_PREVIEW_EXTS.has(ext)) return CODE_WITH_PREVIEW;
  if (
    kind === 'image' ||
    kind === 'video' ||
    kind === 'audio' ||
    kind === 'pdf' ||
    kind === 'font' ||
    kind === 'archive' ||
    kind === 'office' ||
    kind === 'sqlite' ||
    kind === 'wasm' ||
    kind === 'other'
  ) {
    return MEDIA;
  }
  return CODE;
}

/** Views that read the file's text through its buffer, so the pane holds the buffer while the tab is open. */
export function needsBuffer(path: WsPath | string, view: ViewMode): boolean {
  if (view === 'code' || view === 'markdown' || view === 'rich' || view === 'board' || view === 'page' || view === 'kanban' || view === 'article') return true;
  if (view !== 'media') return false;
  const kind = fileKindOf(path);
  const ext = extensionOf(path) ?? '';
  return kind === 'csv' || kind === 'notebook' || kind === 'diagram' || kind === 'data' || ext === 'svg' || JSON_PREVIEW_EXTS.has(ext);
}

/**
 * Views switchable for `path`, accounting for loaded text: `.md` notes only
 * offer Kanban when they carry Obsidian `kanban-plugin:` frontmatter (or are
 * already open in Kanban view). Article sits between Markdown and Text.
 */
export function allowedViewsFor(path: WsPath | string, text?: string, currentView?: ViewMode): readonly ViewMode[] {
  const { allowed } = viewRuleFor(path);
  if (fileKindOf(path) === 'note' && (currentView === 'kanban' || (text !== undefined && isObsidianKanbanMarkdown(text)))) {
    return ['kanban', ...allowed.filter((v) => v !== 'article')];
  }
  return allowed;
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
  article: 'Article',
};

/** Pane-header button label for `view` on `path` (`Text` for raw `.md`, `Code` elsewhere). */
export function viewLabelFor(path: WsPath | string, view: ViewMode): string {
  if (view === 'code' && fileKindOf(path) === 'note') return 'Text';
  return VIEW_LABELS[view];
}
