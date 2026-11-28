import { stat } from 'node:fs/promises';
import { parseMediaUrl } from '../../contracts/media-protocol';
import type { WsPath } from '../../contracts/paths';
import { extensionOf, MEDIA_TYPES } from '../../shared/mime';
import { toWsPath } from '../../shared/workspace-path';
import { fileResponse } from '../range-response';

/**
 * Block: media-protocol (main). `canvas-file://` streaming with HTTP Range,
 * ported from StrataCanvas `electron/main.ts` (VISION §2). Every request
 * resolves through `access`; only `MEDIA_TYPES` (`src/shared/mime`) are served.
 * PDFs are shown in frames by Chromium's own viewer (Phase 5 decision 17).
 */
export { MEDIA_TYPES };

/** Chromium's built-in PDF viewer, which Electron runs as frames inside the app window. */
export const PDF_VIEWER_ORIGIN = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';

/** Whether a URL is a `canvas-file:` PDF of the given workspace (host names are lower case). */
export function isWorkspacePdfUrl(url: string, workspaceId: string | null): boolean {
  if (!workspaceId) return false;
  const parsed = parseMediaUrl(url);
  return parsed !== null && parsed.workspaceId === workspaceId.toLowerCase() && extensionOf(parsed.path) === 'pdf';
}

/** The media type for a path, or undefined when the protocol does not serve it. */
export function mediaTypeOf(path: string): string | undefined {
  const dot = path.lastIndexOf('.');
  if (dot < 0 || dot < path.lastIndexOf('/')) return undefined;
  return MEDIA_TYPES[path.slice(dot + 1).toLowerCase()];
}

export interface MediaProtocolDeps {
  /** The open workspace's id, or null with none open. */
  workspaceId(): string | null;
  /** `access.resolve`: the absolute path, or a throw when the path is not granted. */
  resolve(path: WsPath): Promise<string>;
}

export function createMediaHandler(deps: MediaProtocolDeps): (request: Request) => Promise<Response> {
  const deny = (status: number, text: string) => new Response(text, { status, headers: { 'Content-Type': 'text/plain' } });

  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return deny(405, 'Method not allowed');
    const parsed = parseMediaUrl(request.url);
    if (!parsed) return deny(400, 'Bad request');
    // Host names are lower case; workspace ids are lower-case UUIDs.
    if (parsed.workspaceId !== deps.workspaceId()?.toLowerCase()) return deny(403, 'Forbidden');

    let path: WsPath;
    try {
      path = toWsPath(parsed.path);
    } catch {
      return deny(400, 'Bad request');
    }
    const type = mediaTypeOf(path);
    if (!type) return deny(415, 'Unsupported type');

    let absolute: string;
    try {
      absolute = await deps.resolve(path);
    } catch {
      return deny(403, 'Forbidden');
    }
    let size: number;
    try {
      const s = await stat(absolute);
      if (!s.isFile()) return deny(404, 'Not found');
      size = s.size;
    } catch {
      return deny(404, 'Not found');
    }

    const headers: Record<string, string> = {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    // SVG can carry script. It is only shown through <img>; this keeps it inert anywhere else.
    if (type === 'image/svg+xml') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    // Chromium's viewer still renders a sandboxed PDF document; the sandbox keeps it inert if anything else loads it.
    if (type === 'application/pdf') headers['Content-Security-Policy'] = 'sandbox';

    return fileResponse(request, absolute, size, headers);
  };
}
