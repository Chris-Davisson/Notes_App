import { extensionOf } from '../../shared/mime';
import type { RichDocFormat } from './index';

/** Which rich document format a path is, by extension: these files are read and written as Markdown. */
export function richDocFormat(path: string): RichDocFormat | null {
  const ext = extensionOf(path);
  return ext === 'docx' || ext === 'rtf' ? ext : null;
}

/** The converters live in md.cjs with remark, loaded on first use (`scripts/build-electron.mjs`). */
export const loadRichDocs = () => import('../rich-docs/index');
