import type { WsPath } from '../../contracts/paths';
import { type Look, LOOKS, type ViewMode, type ViewRule } from '../../contracts/view-renderers';
import { extensionOf } from '../mime';
import { fileKindOf, knownExtensions } from '.';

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
const looks = Object.keys(LOOKS) as Look[];
const NOTE: ViewRule = { default: 'markdown', allowed: ['markdown', 'code', ...looks] };
/** Word documents keep the read-only Office preview as a third view. */
const WORD: ViewRule = { default: 'rich', allowed: ['rich', 'markdown', 'media'] };
const RTF: ViewRule = { default: 'rich', allowed: ['rich', 'markdown'] };
const WEB: ViewRule = { default: 'web', allowed: ['web', 'code', ...looks] };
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

export const configurableExtensions = [...new Set([...knownExtensions, 'rtf', ...JSON_PREVIEW_EXTS])]
  .filter((ext) => viewRuleFor('file.' + ext).allowed.length > 1);

export function cleanViews(input: unknown): Record<string, ViewMode> {
  const result: Record<string, ViewMode> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return result;
  for (const ext of configurableExtensions) {
    const view = (input as Record<string, ViewMode>)[ext];
    if (view && viewRuleFor('file.' + ext).allowed.includes(view)) result[ext] = view;
  }
  return result;
}

export function preferredView(path: string, defaults?: Record<string, ViewMode>): ViewMode {
  const rule = viewRuleFor(path);
  const view = defaults?.[extensionOf(path) ?? ''];
  return view && rule.allowed.includes(view) ? view : rule.default;
}
