import { EXTERNAL_SCHEMES } from '../contracts/app';

/**
 * What the app window may hand to the system (`window.ts`: window opens and
 * navigations): absolute `http:`, `https:` and `mailto:` URLs only (Phase 4
 * decision 10). Anything else (`file:`, `javascript:`, custom app schemes,
 * relative paths) is refused, so a note or a board cannot launch local programs.
 */
export function externalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!EXTERNAL_SCHEMES.includes(url.protocol)) return null;
  if (url.protocol !== 'mailto:' && !url.hostname) return null;
  return url.href;
}
