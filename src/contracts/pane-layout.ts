import type { WsPath } from './paths';
import type { ViewMode } from './view-renderers';

/**
 * Block: pane-layout (renderer). The Viewport Layout Engine (VISION
 * Clarification 3): recursive splits, tabs per pane, Zen mode, one app window.
 * The model is plain data with pure commands; the session is saved per
 * workspace (Phase 3 decision 4).
 */
export type TabContent =
  | { type: 'file'; path: WsPath; view: ViewMode }
  | { type: 'history'; path: WsPath }
  | { type: 'deletedFiles' }
  | { type: 'brokenReferences' }
  | { type: 'settings' }
  /** Workspace search (Phase 6 decision 6); one per pane, like Settings. */
  | { type: 'search' }
  /** A terminal (Phase 7): `id` names its shell in terminal-host; a copy (a split) gets a new one. */
  | { type: 'terminal'; id: string }
  /** A blank start tab opened from the tab bar's + button; shows the start pane. */
  | { type: 'newTab'; id: string };

export interface Tab {
  id: string;
  content: TabContent;
}

export interface PaneNode {
  type: 'pane';
  id: string;
  tabs: Tab[];
  /** The shown tab's id; null when the pane has no tabs. */
  active: string | null;
}

export interface SplitNode {
  type: 'split';
  id: string;
  /** `row`: children side by side; `column`: stacked. */
  direction: 'row' | 'column';
  children: LayoutNode[];
  /** Each child's share of the split, summing to 1. */
  sizes: number[];
}

export type LayoutNode = PaneNode | SplitNode;

export interface Layout {
  root: LayoutNode;
  activePane: string;
  /** Only the active pane is shown, without the sidebar. */
  zen: boolean;
}

export type SplitEdge = 'left' | 'right' | 'top' | 'bottom';

export type LayoutCommand =
  /**
   * Focuses a tab with this content in the pane (default: the active pane). Otherwise a `newTab` is added at the
   * end of the strip, other content takes the place of an active `newTab`, and anything else goes after the active tab.
   */
  | { type: 'open'; content: TabContent; pane?: string }
  | { type: 'activate'; pane: string; tab: string }
  /** Puts `with` where `tab` was in the pane and activates it if `tab` was active (a tree click, Phase 3 decision 1). */
  | { type: 'replace'; pane: string; tab: string; with: Tab }
  | { type: 'close'; pane: string; tab: string }
  /** Moves a tab into another pane, at `index` or after its active tab. */
  | { type: 'move'; tab: string; toPane: string; index?: number }
  /** A new pane at `edge` of `pane`, holding `tab` (moved), or `content`, or else a copy of the pane's active tab. */
  | { type: 'split'; pane: string; edge: SplitEdge; tab?: string; content?: TabContent }
  | { type: 'focus'; pane: string }
  | { type: 'resize'; split: string; sizes: number[] }
  | { type: 'setView'; pane: string; tab: string; view: ViewMode }
  | { type: 'toggleZen' }
  /** A file or folder moved: tabs on it, or under it, follow. */
  | { type: 'retarget'; from: WsPath; to: WsPath }
  /** Closes every tab on these paths (deleted files). */
  | { type: 'closePaths'; paths: WsPath[] };
