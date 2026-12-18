/**
 * Pure SVG extraction, sanitization, and filename slug helpers for LLM output.
 * Keeps generated SVGs strictly self-contained and safe to save in a workspace
 * and display via `<img>` / `SvgSequence`.
 */

const THINK_BLOCK = /<think\b[^>]*>[\s\S]*?<\/think>/gi;
const SVG_BLOCK = /<svg\b[^>]*>[\s\S]*?<\/svg>/gi;
const DRAWABLE_ELEMENT = /<(?:path|circle|ellipse|rect|polygon|polyline|line|g|text|use|symbol)\b/i;

/** Removes reasoning-model `<think>...</think>` blocks before parsing output. */
export function stripThinking(raw: string): string {
  return raw.replace(THINK_BLOCK, '').trim();
}

/** Strips unsafe executable/external constructs and ensures valid `xmlns` and `viewBox`. */
export function sanitizeSvg(rawSvg: string): string | null {
  const match = /<svg\b[^>]*>[\s\S]*?<\/svg>/i.exec(rawSvg.trim());
  if (!match) return null;
  let svg = match[0];

  // Drop executable or embedded foreign containers.
  svg = svg
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<audio\b[\s\S]*?<\/audio>/gi, '')
    .replace(/<video\b[\s\S]*?<\/video>/gi, '');

  // Strip @import or remote url(...) inside inline <style> blocks.
  svg = svg.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_full, css: string) => {
    const cleanCss = css
      .replace(/@import[^;]*;?/gi, '')
      .replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none');
    return `<style>${cleanCss}</style>`;
  });

  // Remove inline DOM event handlers (onload, onclick, onmouseover, etc.).
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Remove unsafe href / xlink:href / src references (keep local `#id` fragment refs).
  svg = svg.replace(
    /\s+(?:xlink:)?(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (full, dq?: string, sq?: string) => {
      const val = (dq ?? sq ?? '').trim();
      if (val.startsWith('#')) return full;
      return '';
    },
  );

  // Strip any remote url(...) in presentation attributes (keep local url(#id)).
  svg = svg.replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none');

  // Ensure XML namespace and viewBox exist on the opening <svg ...> tag so Chromium renders it cleanly in <img>.
  svg = svg.replace(/^<svg\b([^>]*)>/i, (_open, rawAttrs: string) => {
    let attrs = rawAttrs;
    if (!/\bxmlns\s*=/i.test(attrs)) {
      attrs = ` xmlns="http://www.w3.org/2000/svg"${attrs}`;
    }
    if (!/\bviewBox\s*=/i.test(attrs)) {
      const w = /\bwidth\s*=\s*["']?(\d+(?:\.\d+)?)/i.exec(attrs)?.[1];
      const h = /\bheight\s*=\s*["']?(\d+(?:\.\d+)?)/i.exec(attrs)?.[1];
      attrs += ` viewBox="0 0 ${w ?? '128'} ${h ?? '128'}"`;
    }
    return `<svg${attrs}>`;
  });

  if (!DRAWABLE_ELEMENT.test(svg)) return null;
  return svg.trim() + '\n';
}

/** Extracts and sanitizes all `<svg>...</svg>` blocks from model text (handling markdown fences & `<think>` tags). */
export function extractSvgs(rawOutput: string): string[] {
  const cleaned = stripThinking(rawOutput);
  const matches = cleaned.match(SVG_BLOCK) ?? [];
  const svgs: string[] = [];
  for (const m of matches) {
    const safe = sanitizeSvg(m);
    if (safe) svgs.push(safe);
  }
  return svgs;
}

/** Converts a heading or title into a safe lowercase kebab-case path segment. */
export function svgSlug(s: string, maxLen = 32): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

/** Builds a safe, readable lowercase filename stem (no extension) from article title and optional section heading. */
export function svgFilenameStem(title: string, section?: string, suffix = 'icon'): string {
  const parts = [svgSlug(title), section ? svgSlug(section) : '', svgSlug(suffix)].filter(Boolean);
  const combined = parts.join('-').replace(/-+/g, '-');
  return combined || 'generated-icon';
}

/**
 * Picks the workspace-relative target folder and filename stem for generated SVGs.
 * When `svgDir` is set (default `assets/svg`), files are grouped cleanly under
 * `<svgDir>/<article-slug>/<section-or-icon>.svg`; when empty, they save beside the note.
 */
export function svgPlacement(
  svgDir: string,
  noteDir: string,
  title: string,
  section?: string,
  suffix = 'icon',
): { folder: string; stem: string } {
  const cleanDir = svgDir.replace(/^\/+|\/+$/g, '');
  if (!cleanDir) {
    return { folder: noteDir, stem: svgFilenameStem(title, section, suffix) };
  }
  const articleFolder = svgSlug(title, 48) || 'article';
  const sectionPart = section ? svgSlug(section) : '';
  const suffixPart = svgSlug(suffix) || 'icon';
  const stem = [sectionPart, suffixPart].filter(Boolean).join('-') || 'icon';
  return { folder: `${cleanDir}/${articleFolder}`, stem };
}
