import type { WebContents, WebFrameMain } from 'electron';
import type { KeyInput } from '../../contracts/command-palette';
import { MEDIA_SCHEME } from '../../contracts/media-protocol';
import { parseWebUrl, WEB_SCHEME } from '../../contracts/web-sandbox';
import { isYoutubeEmbedUrl, isYoutubeOrigin } from '../../shared/youtube';
import { PDF_VIEWER_ORIGIN } from '../media-protocol';

const isWebUrl = (url: string) => url.startsWith(`${WEB_SCHEME}:`);
const isPdfFrameUrl = (url: string) => url.startsWith(`${MEDIA_SCHEME}:`) || url.startsWith(PDF_VIEWER_ORIGIN);

/**
 * Whether a page frame may navigate (Phase 5 decision 8). A frame may go to a
 * live token's URL only from a blank frame or from a page of the same token,
 * so a page moves between files of its own folder and nowhere else; nested
 * `about:blank` and `about:srcdoc` frames are allowed. Everything else is
 * blocked and nothing is handed to the system browser.
 */
export function frameNavigationAllowed(fromUrl: string, toUrl: string, isLive: (token: string) => boolean): boolean {
  if (toUrl === 'about:blank' || toUrl === 'about:srcdoc') return true;
  const to = parseWebUrl(toUrl);
  if (!to || !isLive(to.token)) return false;
  if (!isWebUrl(fromUrl)) return true;
  return parseWebUrl(fromUrl)?.token === to.token;
}

export interface PdfNavigation {
  fromUrl: string;
  toUrl: string;
  /** The navigating frame's parent URL; null for a frame of the app's own document. */
  parentUrl: string | null;
}

/**
 * Whether a PDF frame may navigate (Phase 5 decision 20). A frame of the app's
 * document may load an open-workspace PDF from a blank frame or from another
 * PDF URL (a changed file's new version). Under it, Chromium's viewer loads its
 * own frames (the viewer origin under the PDF frame or under a viewer frame).
 * Nothing else.
 */
export function pdfNavigationAllowed(nav: PdfNavigation, isWorkspacePdf: (url: string) => boolean): boolean {
  const { fromUrl, toUrl, parentUrl } = nav;
  if (toUrl.startsWith(PDF_VIEWER_ORIGIN)) return parentUrl !== null && (isWorkspacePdf(parentUrl) || parentUrl.startsWith(PDF_VIEWER_ORIGIN));
  if (parentUrl !== null || !isWorkspacePdf(toUrl)) return false;
  return fromUrl === '' || fromUrl === 'about:blank' || isWorkspacePdf(fromUrl);
}

export interface YoutubeNavigation extends PdfNavigation {
  /** An ancestor of the navigating frame is a YouTube frame. */
  insideYoutube: boolean;
}

/**
 * Whether a YouTube frame may navigate (Phase 5 decision 35), the one place
 * the renderer reaches the network. A frame of the app's document may load a
 * privacy-enhanced embed URL from a blank frame or from another embed; frames
 * YouTube opens inside its player may go to any `https:` URL. Nothing else,
 * and nothing is handed out (YouTube's popups go through the window-open handler).
 */
export function youtubeNavigationAllowed(nav: YoutubeNavigation): boolean {
  const { fromUrl, toUrl, parentUrl, insideYoutube } = nav;
  if (insideYoutube) return toUrl.startsWith('https:');
  if (parentUrl !== null || !isYoutubeEmbedUrl(toUrl)) return false;
  return fromUrl === '' || fromUrl === 'about:blank' || isYoutubeEmbedUrl(fromUrl);
}

/** Whether a frame is, or is inside, a PDF or YouTube frame. */
function inEmbedFrame(frame: WebFrameMain | null | undefined): boolean {
  for (let f = frame; f; f = f.parent) if (isPdfFrameUrl(f.url) || isYoutubeOrigin(f.url)) return true;
  return false;
}

/** Whether an ancestor of a frame (not the frame itself) is a YouTube frame. */
function insideYoutube(frame: WebFrameMain | null | undefined): boolean {
  for (let f = frame?.parent; f; f = f.parent) if (isYoutubeOrigin(f.url)) return true;
  return false;
}

export interface FrameGuardOptions {
  isLive(token: string): boolean;
  /** True for a `canvas-file:` PDF of the open workspace. */
  isWorkspacePdf(url: string): boolean;
  /** True when the key is one of the keymap's hotkeys. */
  isHotkey(input: KeyInput): boolean;
  /** A hotkey pressed while a page, PDF or YouTube frame had focus; main forwards it to the renderer (`web:key`). */
  onHotkey(input: KeyInput): void;
}

/**
 * Installs the subframe rules on the app window: page frames
 * (`frameNavigationAllowed`), PDF frames (`pdfNavigationAllowed`), YouTube
 * frames (`youtubeNavigationAllowed`), and keymap hotkeys pressed inside any of
 * them, which the renderer's capture-phase dispatcher never sees (decisions 9, 20, 35).
 */
export function guardWebFrames(contents: WebContents, options: FrameGuardOptions): void {
  contents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame) return;
    const frame = details.frame;
    const fromUrl = frame?.url ?? '';
    const parent = frame?.parent ?? null;
    // A frame whose parent is the top frame belongs to the app's own document.
    const parentUrl = parent?.parent ? parent.url : null;
    if (frameNavigationAllowed(fromUrl, details.url, options.isLive)) return;
    if (pdfNavigationAllowed({ fromUrl, toUrl: details.url, parentUrl }, options.isWorkspacePdf)) return;
    if (youtubeNavigationAllowed({ fromUrl, toUrl: details.url, parentUrl, insideYoutube: insideYoutube(frame) })) return;
    details.preventDefault();
  });
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const focused = contents.focusedFrame;
    if (!focused || !(isWebUrl(focused.url) || inEmbedFrame(focused))) return;
    const key: KeyInput = { key: input.key, code: input.code, ctrlKey: input.control, metaKey: input.meta, altKey: input.alt, shiftKey: input.shift };
    if (!options.isHotkey(key)) return;
    event.preventDefault();
    options.onHotkey(key);
  });
}
