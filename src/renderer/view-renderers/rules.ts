import type { WsPath } from '../../contracts/paths';
import type { ViewMode, ViewRule } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';

/**
 * Default view by extension (VISION Clarification 3): `.md` and `.txt` → Rich
 * Note; `.html` → Live Web; `.canvas` → Whiteboard; media, PDF and `.csv` →
 * Data/Media; any other file → Code/Raw. Any text file can switch to Code/Raw.
 */
const RICH: ViewRule = { default: 'rich', allowed: ['rich', 'code'] };
const WEB: ViewRule = { default: 'web', allowed: ['web', 'code'] };
const BOARD: ViewRule = { default: 'board', allowed: ['board', 'code'] };
const MEDIA_TEXT: ViewRule = { default: 'media', allowed: ['media', 'code'] };
const MEDIA: ViewRule = { default: 'media', allowed: ['media'] };
const CODE: ViewRule = { default: 'code', allowed: ['code'] };

export function viewRuleFor(path: WsPath | string): ViewRule {
  const kind = fileKindOf(path);
  if (kind === 'note' || /\.txt$/i.test(path)) return RICH;
  if (kind === 'html') return WEB;
  if (kind === 'board') return BOARD;
  if (kind === 'csv' || /\.svg$/i.test(path)) return MEDIA_TEXT;
  if (kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf' || kind === 'other') return MEDIA;
  return CODE;
}

/** Views that read the file's text through its buffer, so the pane holds the buffer while the tab is open. */
export function needsBuffer(path: WsPath | string, view: ViewMode): boolean {
  return view === 'code' || view === 'rich' || view === 'board' || (view === 'media' && fileKindOf(path) === 'csv');
}

export const VIEW_LABELS: Record<ViewMode, string> = {
  rich: 'Rich',
  web: 'Web',
  code: 'Code',
  media: 'Preview',
  board: 'Board',
};
