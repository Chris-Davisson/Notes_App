/**
 * Block: whiteboard-view. Detects and assembles self-contained internal
 * HTML/CSS/JS web pages held directly inside a `.page` or `.canvas` text node
 * (no external `<script src>`, `<link rel="stylesheet" href>`, or `@import`).
 */

export interface InlineWebPage {
  html: string;
  title: string;
}

const FULL_DOC_START = /^(?:<!doctype\s+html\b|<html\b)/i;
const DOC_OR_CONTENT_TAG =
  /<(?:\/html|head|body|style|div|main|section|article|header|footer|nav|canvas|svg|table|form|button|input|h[1-6]|p|ul|ol|span|figure|dialog|details)\b/i;
const VISIBLE_HTML_TAG =
  /<(?:div|main|section|article|header|footer|nav|canvas|svg|table|form|button|input|h[1-6]|p|ul|ol|span|label|textarea|select|img|a|video|audio|figure|dialog|details|progress|meter|fieldset)\b/i;
const INTERNAL_STYLE_OR_SCRIPT = /<(?:style|script)\b/i;
const TITLE_TAG = /<title[^>]*>([\s\S]*?)<\/title>/i;

const isInternalUri = (raw: string): boolean => {
  const v = raw.trim().toLowerCase();
  return v === '' || v.startsWith('data:') || v.startsWith('blob:') || v.startsWith('#');
};

/**
 * True when `html` or `css` references external scripts or stylesheets
 * (`<script src=...>`, `<link rel="stylesheet" href=...>`, `@import`).
 */
export function hasExternalWebDeps(html: string, css = ''): boolean {
  // Strip HTML comments so commented-out examples don't false-positive.
  const cleanHtml = html.replace(/<!--[\s\S]*?-->/g, '');

  for (const m of cleanHtml.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = m[1] ?? '';
    const src = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const val = src?.[1] ?? src?.[2] ?? src?.[3];
    if (val !== undefined && !isInternalUri(val)) return true;
  }

  for (const m of cleanHtml.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1] ?? '';
    const rel = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const relVal = (rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? '').toLowerCase();
    if (!/\b(?:stylesheet|modulepreload|preload)\b/.test(relVal)) continue;
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const hrefVal = href?.[1] ?? href?.[2] ?? href?.[3];
    if (hrefVal !== undefined && !isInternalUri(hrefVal)) return true;
  }

  const styleChunks: string[] = css ? [css] : [];
  for (const m of cleanHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    styleChunks.push(m[1] ?? '');
  }
  for (const sheet of styleChunks) {
    const cleanCss = sheet.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of cleanCss.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^)\s;]+))/gi)) {
      const target = m[1] ?? m[2] ?? m[3] ?? '';
      if (!isInternalUri(target)) return true;
    }
  }

  return false;
}

function titleOf(html: string): string {
  const m = TITLE_TAG.exec(html);
  const clean = m?.[1]?.replace(/\s+/g, ' ').trim();
  return clean || 'HTML Page';
}

function assembleDocument(html: string, css: string, js: string): string {
  const styleTag = css.trim() ? `<style>\n${css}\n</style>` : '';
  const scriptTag = js.trim() ? `<script>\n${js}\n</script>` : '';

  if (FULL_DOC_START.test(html.trim())) {
    let out = html;
    if (styleTag) {
      if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, `${styleTag}\n</head>`);
      else if (/<body\b[^>]*>/i.test(out)) out = out.replace(/<body\b[^>]*>/i, (m) => `<head>${styleTag}</head>\n${m}`);
      else out = `${styleTag}\n${out}`;
    }
    if (scriptTag) {
      if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, `${scriptTag}\n</body>`);
      else if (/<\/html>/i.test(out)) out = out.replace(/<\/html>/i, `${scriptTag}\n</html>`);
      else out = `${out}\n${scriptTag}`;
    }
    return out;
  }

  return `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n${styleTag}\n</head>\n<body>\n${html}\n${scriptTag}\n</body>\n</html>`;
}

interface FencedBlock {
  lang: string;
  body: string;
}

/** Parses text if and only if it consists solely of fenced code blocks (plus blank lines). */
function parseOnlyFencedBlocks(text: string): FencedBlock[] | null {
  const lines = text.split(/\r?\n/);
  const blocks: FencedBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      i++;
      continue;
    }
    const open = /^[ \t]*(`{3,}|~{3,})[ \t]*([a-zA-Z0-9_-]*)[ \t]*$/.exec(line);
    if (!open) return null;
    const fenceChar = open[1]![0]!;
    const fenceLen = open[1]!.length;
    const lang = (open[2] ?? '').toLowerCase();
    i++;
    const bodyLines: string[] = [];
    let closed = false;
    while (i < lines.length) {
      const cur = lines[i]!;
      const closeMatch = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(cur);
      if (closeMatch && closeMatch[1]![0] === fenceChar && closeMatch[1]!.length >= fenceLen) {
        closed = true;
        i++;
        break;
      }
      bodyLines.push(cur);
      i++;
    }
    if (!closed) return null;
    blocks.push({ lang, body: bodyLines.join('\n') });
  }
  return blocks.length > 0 ? blocks : null;
}

/**
 * Returns an assembled standalone HTML document when `text` represents a
 * self-contained web page whose HTML, CSS, and JS are all held internally:
 *
 * 1. Raw full HTML document (`<!doctype html>` or `<html>`) with no external deps.
 * 2. Raw HTML fragment containing visible markup + inline `<style>` / `<script>` and no external deps.
 * 3. Card holding only fenced `html` (+ optional `css` / `js`) blocks with no external deps.
 *
 * Returns `null` for ordinary Markdown, prose with code samples, bare XSS tags
 * (`<script>alert(1)</script>`), or HTML referencing external scripts/stylesheets.
 */
export function extractInlineWebPage(text: string): InlineWebPage | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. Raw full HTML document.
  if (FULL_DOC_START.test(trimmed)) {
    if (!DOC_OR_CONTENT_TAG.test(trimmed) || hasExternalWebDeps(trimmed)) return null;
    return { html: trimmed, title: titleOf(trimmed) };
  }

  // 2. Raw HTML fragment with internal <style> and/or <script> + visible markup.
  if (trimmed.startsWith('<') && INTERNAL_STYLE_OR_SCRIPT.test(trimmed) && VISIBLE_HTML_TAG.test(trimmed)) {
    if (hasExternalWebDeps(trimmed)) return null;
    const html = assembleDocument(trimmed, '', '');
    return { html, title: titleOf(trimmed) };
  }

  // 3. Fenced-only html (+ optional css / js) blocks.
  if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
    const blocks = parseOnlyFencedBlocks(trimmed);
    if (!blocks) return null;
    const htmlParts: string[] = [];
    const cssParts: string[] = [];
    const jsParts: string[] = [];
    for (const b of blocks) {
      if (b.lang === 'html' || b.lang === 'htm') htmlParts.push(b.body);
      else if (b.lang === 'css') cssParts.push(b.body);
      else if (b.lang === 'js' || b.lang === 'javascript') jsParts.push(b.body);
      else return null;
    }
    if (htmlParts.length === 0) return null;
    const rawHtml = htmlParts.join('\n').trim();
    const rawCss = cssParts.join('\n').trim();
    const rawJs = jsParts.join('\n').trim();
    if (!rawHtml) return null;

    const hasOwnStyleOrScript = INTERNAL_STYLE_OR_SCRIPT.test(rawHtml);
    const isFullDoc = FULL_DOC_START.test(rawHtml) && DOC_OR_CONTENT_TAG.test(rawHtml);
    const hasPairedAssets = rawCss.length > 0 || rawJs.length > 0;
    if (!isFullDoc && !hasPairedAssets && !(hasOwnStyleOrScript && VISIBLE_HTML_TAG.test(rawHtml))) return null;
    if (hasExternalWebDeps(rawHtml, rawCss)) return null;

    const assembled = assembleDocument(rawHtml, rawCss, rawJs);
    return { html: assembled, title: titleOf(rawHtml) };
  }

  return null;
}
