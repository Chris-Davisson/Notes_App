import { protocol } from 'electron';
import { MEDIA_SCHEME } from '../contracts/media-protocol';
import { WEB_SCHEME } from '../contracts/web-sandbox';

/**
 * The single registerSchemesAsPrivileged call (VISION §5 process rule 6).
 * Electron honors only one call, and it must run before `app.whenReady`.
 */
const PRIVILEGED_SCHEMES: Electron.CustomScheme[] = [
  // media-protocol: standard and secure so <img>/<video> accept it; stream for seeking.
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // web-sandbox: CORS and fetch for modules and fetch() from opaque-origin frames; stream for <video> seeking (Phase 5 decision 3).
  { scheme: WEB_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true, stream: true } },
];

export function registerPrivilegedSchemes(): void {
  protocol.registerSchemesAsPrivileged(PRIVILEGED_SCHEMES);
}
