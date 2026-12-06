import { DEFAULT_STYLE } from '../../shared/md-bridge/style';
import { parseMarkdown } from '../../shared/md-bridge/parse';
import { serializeBlocks } from '../../shared/md-bridge/stringify';
import { docxToMdast, mdastToDocx } from './docx';
import { mdastToRtf, rtfToMdast } from './rtf';

/**
 * Rich documents (.docx, .rtf) edited as Markdown: write-path converts on
 * read and on write, so buffers, editors, autosave, conflicts and history see
 * a Markdown text file. Loaded lazily from md.cjs with the rest of remark.
 */
export type RichDocFormat = 'docx' | 'rtf';

/** The file's content as Markdown; null when the bytes are not that format. An empty file is an empty document. */
export function richDocToMarkdown(format: RichDocFormat, bytes: Uint8Array): string | null {
  if (bytes.length === 0) return '';
  const root = format === 'docx' ? docxToMdast(bytes) : rtfToMdast(new TextDecoder('latin1').decode(bytes));
  if (!root) return null;
  const md = serializeBlocks(root.children, DEFAULT_STYLE, '\n');
  return md ? `${md}\n` : '';
}

/** Markdown as the format's bytes. `original` (the file as it is now) keeps a Word document's styles and page setup. */
export function markdownToRichDoc(format: RichDocFormat, markdown: string, original: Uint8Array | null): Uint8Array {
  const root = parseMarkdown(markdown);
  return format === 'docx' ? mdastToDocx(root, original) : new TextEncoder().encode(mdastToRtf(root));
}
