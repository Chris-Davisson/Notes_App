import { offersView, type FeatureSettings } from '../../contracts/features';
import type { ViewMode } from '../../contracts/view-renderers';
import { noteLayout } from '../../shared/article';
import { fileKindOf } from '../../shared/file-kind';
import { viewRuleFor } from '../../shared/file-kind/views';

/** Filter picker shortcuts only, after the file rules have determined supported views. */
export function visibleFileViews(settings: FeatureSettings | null | undefined, allowed: readonly ViewMode[],
  path: string, text: string | undefined, current: ViewMode, saved?: ViewMode, extensionDefault?: ViewMode) {
  const natural = viewRuleFor(path).default;
  const layout = text && fileKindOf(path) === 'note' ? noteLayout(text) : undefined;
  // HTML and preview-only formats still need a way back to their only text editor.
  const sourceEditor = natural === 'web' || natural === 'media';
  return allowed.filter(view => (sourceEditor && view === 'code') || view === current || view === saved || view === extensionDefault ||
    view === natural || view === layout || offersView(settings, view));
}
