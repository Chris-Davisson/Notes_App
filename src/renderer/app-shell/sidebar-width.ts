/**
 * Block: app-shell (renderer). The sidebar's drag-to-resize width: within
 * `sidebarWidthRange`, and never so wide that the main area drops below
 * `minPaneSizePx`.
 */
export function clampSidebarWidth(width: number, viewport: number, range: readonly [number, number], minMain: number): number {
  const [narrowest, widest] = range;
  const most = Math.max(narrowest, Math.min(widest, viewport - minMain));
  return Math.round(Math.min(Math.max(width, narrowest), most));
}
