/**
 * The height a PDF card needs to show every page at its current width, in
 * Chromium's PDF viewer (Phase 5 decision 31): the viewer fits the widest page
 * to the frame's width, under its toolbar, each page inset and the pages
 * separated. The viewer's numbers are Chromium's, measured against the app.
 */
export interface PageSize {
  width: number;
  height: number;
}

/** CSS pixels per PDF point at the viewer's 100%. */
const PX_PER_POINT = 96 / 72;
/** The viewer's toolbar above the pages, in CSS pixels. */
export const VIEWER_TOOLBAR_PX = 56;
/** Space the viewer keeps around each page, in document pixels (scaled with the zoom). */
const PAGE_INSET_X = 10;
const PAGE_INSET_Y = 10;
/** Gap between pages, in document pixels. */
const PAGE_GAP = 4;
/** Slack so rounding never leaves a scrollbar. */
const SLACK_PX = 4;

/** The card height, header and borders included, that shows all `pages` in a body `bodyWidth` wide. */
export function pdfCardHeight(bodyWidth: number, pages: readonly PageSize[], chrome: number): number {
  const widest = Math.max(...pages.map((p) => p.width)) * PX_PER_POINT + PAGE_INSET_X;
  const zoom = bodyWidth / widest;
  const doc = pages.reduce((sum, p) => sum + p.height * PX_PER_POINT + PAGE_INSET_Y, 0) + PAGE_GAP * (pages.length - 1);
  return Math.ceil(chrome + VIEWER_TOOLBAR_PX + doc * zoom + SLACK_PX);
}
