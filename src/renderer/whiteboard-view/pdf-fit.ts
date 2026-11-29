/**
 * The size a PDF card needs to show every page in Chromium's PDF viewer
 * (Phase 5 decision 31), opened with `#navpanes=0` so no thumbnail sidebar
 * takes width. The viewer fits the widest page to the frame's width, but never
 * past 100%, under its toolbar, with a margin round each page that scales
 * with the zoom. The numbers were measured against the app's viewer.
 */
export interface PageSize {
  width: number;
  height: number;
}

/** CSS pixels per PDF point at the viewer's 100%. */
const PX_PER_POINT = 96 / 72;
/** The viewer's widest zoom when it fits a page to the width. */
const MAX_VIEWER_ZOOM = 1;
/** The viewer's toolbar above the pages, in CSS pixels. */
const VIEWER_TOOLBAR_PX = 56;
/** Width the viewer keeps beside the pages: fixed CSS pixels, plus document pixels that scale with the zoom. */
const SIDE_FIXED_PX = 16;
const SIDE_DOC = 14;
/** Above the first page, between pages, and below the last, in document pixels (scaled with the zoom). */
const TOP_DOC = 3;
const GAP_DOC = 16;
const BOTTOM_DOC = 7;
/** Slack so rounding never leaves a scrollbar. */
const SLACK_PX = 4;

/**
 * The body size that shows all `pages` in a frame `bodyWidth` wide: the same
 * width, or narrower when the viewer would stop at 100% and leave space beside
 * the pages. `chromeHeight` (header and borders) is added to the height.
 */
export function pdfCardFit(bodyWidth: number, pages: readonly PageSize[], chromeHeight: number): { bodyWidth: number; height: number } {
  const widest = Math.max(...pages.map((p) => p.width)) * PX_PER_POINT + SIDE_DOC;
  let zoom = (bodyWidth - SIDE_FIXED_PX) / widest;
  let width = bodyWidth;
  if (zoom > MAX_VIEWER_ZOOM) {
    zoom = MAX_VIEWER_ZOOM;
    width = Math.ceil(widest * zoom + SIDE_FIXED_PX);
  }
  const doc = TOP_DOC + pages.reduce((sum, p) => sum + p.height * PX_PER_POINT, 0) + GAP_DOC * (pages.length - 1) + BOTTOM_DOC;
  return { bodyWidth: width, height: Math.ceil(chromeHeight + VIEWER_TOOLBAR_PX + doc * zoom + SLACK_PX) };
}
