import type { BrowserWindow, WebFrameMain } from 'electron';
import { parseMediaUrl } from '../../contracts/media-protocol';
import { isWorkspacePdfUrl, PDF_VIEWER_ORIGIN } from '.';

/**
 * Block: media-protocol. Reads and sets the page of Chromium's PDF viewer for
 * a PDF the app shows in an `<iframe>`. The viewer is a frame inside that
 * iframe; main finds it by its parent's URL and runs one fixed expression in
 * it. Only `canvas-file:` PDFs of the open workspace qualify, and the page is
 * a checked integer, so the renderer can never pick the script or the frame.
 * The viewer's `viewport` is Chromium's own API: if a later Electron renames
 * it, both calls answer null or false and the app keeps working without
 * remembered places.
 */
/** Same workspace file, whatever the query, hash or percent-encoding. */
function sameFile(a: string, b: string): boolean {
  const pa = parseMediaUrl(a);
  const pb = parseMediaUrl(b);
  return pa !== null && pb !== null && pa.workspaceId === pb.workspaceId && pa.path === pb.path;
}

function viewerFrame(win: BrowserWindow | undefined, src: string, workspaceId: string | null): WebFrameMain | null {
  if (!win || win.isDestroyed() || !isWorkspacePdfUrl(src, workspaceId)) return null;
  for (const frame of win.webContents.mainFrame.framesInSubtree) {
    if (frame.url.startsWith(PDF_VIEWER_ORIGIN) && frame.parent && sameFile(frame.parent.url, src)) return frame;
  }
  return null;
}

const CURRENT = `(() => { const vp = window.viewer && window.viewer.viewport; const p = vp && typeof vp.getMostVisiblePage === 'function' ? vp.getMostVisiblePage() : null; return Number.isInteger(p) ? p : null; })()`;
const goTo = (index: number) => `(() => { const vp = window.viewer && window.viewer.viewport; if (!vp || typeof vp.goToPage !== 'function') return false; vp.goToPage(${index}); return true; })()`;

export async function currentPdfPage(win: BrowserWindow | undefined, src: string, workspaceId: string | null): Promise<number | null> {
  const frame = viewerFrame(win, src, workspaceId);
  if (!frame) return null;
  try {
    const index: unknown = await frame.executeJavaScript(CURRENT);
    return typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index + 1 : null;
  } catch {
    return null;
  }
}

export async function goToPdfPage(win: BrowserWindow | undefined, src: string, workspaceId: string | null, page: number): Promise<boolean> {
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000) return false;
  const frame = viewerFrame(win, src, workspaceId);
  if (!frame) return false;
  try {
    return (await frame.executeJavaScript(goTo(page - 1))) === true;
  } catch {
    return false;
  }
}
