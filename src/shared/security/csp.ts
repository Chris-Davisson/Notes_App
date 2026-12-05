/**
 * Content-Security-Policy for the app renderer (VISION §5 process rule 1).
 * Bundle scripts only, no eval, no network. Local media comes through
 * canvas-file: (Phase 2). Live Web pages run in `workspace-web:` frames (Phase 5);
 * PDFs in `canvas-file:` frames, shown by Chromium's viewer (Phase 5 decision 17).
 */
export const APP_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data: canvas-file:",
  "img-src 'self' data: blob: canvas-file:",
  "media-src canvas-file:",
  "frame-src workspace-web: canvas-file: http: https:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
