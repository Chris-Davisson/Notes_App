import type { LlmProvider, LlmTask, LlmTaskContext, LlmTaskKind } from '../../contracts/llm';
import { isSafeFileName } from '../workspace-path';

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
export const DEFAULT_OPENAI_URL = 'http://127.0.0.1:1234/v1';
export const DEFAULT_SVG_DIR = 'assets/svg';

export function defaultBaseUrlFor(provider: LlmProvider): string {
  return provider === 'openai' ? DEFAULT_OPENAI_URL : DEFAULT_OLLAMA_URL;
}

/**
 * Normalizes a workspace-relative folder path for generated SVGs (e.g. `assets/svg`).
 * Returns `''` when intentionally cleared (save beside the note). Rejects traversal
 * segments (`..`) or unsafe filenames.
 */
export function cleanSvgDir(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_SVG_DIR;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parts = trimmed.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length === 0) return '';
  for (const part of parts) {
    if (part === '.' || part === '..' || !isSafeFileName(part)) {
      throw new Error('SVG folder must be a safe workspace-relative folder path (e.g. assets/svg).');
    }
  }
  return parts.join('/');
}

export const TASK_KINDS: readonly { value: LlmTaskKind; label: string; description: string }[] = [
  { value: 'svg-icon', label: 'SVG Icon', description: 'Generate one .svg file and embed it into the clicked part.' },
  { value: 'svg-cycle', label: 'Animated SVG', description: 'Generate 3 cycling .svg frames (-01..-03) and embed them.' },
  { value: 'insert-markdown', label: 'Insert Markdown', description: 'Generate Markdown and insert it into the clicked part.' },
  { value: 'replace-selection', label: 'Replace Selection', description: 'Rewrite the currently selected text.' },
  { value: 'frontmatter', label: 'Frontmatter Property', description: 'Generate a value for an article frontmatter property.' },
];

export const BUILTIN_LLM_TASKS: readonly LlmTask[] = [
  {
    id: 'generate-icon',
    name: 'Generate Icon (SVG)',
    kind: 'svg-icon',
    builtin: true,
    prompt:
      'Design a crisp, memorable editorial vector icon or spot illustration for "{{title}}" (section: "{{section}}", placement: {{part}}).\n' +
      'Context:\n{{text}}\n\n' +
      'Visual guidelines:\n' +
      '- Use a clean square viewBox="0 0 128 128" (width="128" height="128") for infobox icons, or viewBox="0 0 240 160" (width="240" height="160") for section illustrations.\n' +
      '- Keep the geometry bold, minimal, and readable at small sizes using 6-18 shapes with clear contrast on both light and dark themes.\n' +
      '- Use harmonious muted editorial tones (slate, terracotta, sage, ochre, indigo, or warm cream) with consistent stroke weights and rounded caps.\n' +
      '- Avoid tiny text labels, external images, scripts, or filters that rely on external assets.\n' +
      '- Return ONLY the raw <svg ...>...</svg> markup with no explanation.',
  },
  {
    id: 'generate-animated-svg',
    name: 'Generate Animated Icon (SVG)',
    kind: 'svg-cycle',
    builtin: true,
    prompt:
      'Design a 3-frame cycling editorial vector illustration for "{{title}}" (section: "{{section}}", placement: {{part}}).\n' +
      'Context:\n{{text}}\n\n' +
      'Animation guidelines:\n' +
      '- Output exactly 3 separate <svg> blocks in order (frame 1, frame 2, frame 3), each sharing the exact same viewBox="0 0 240 160" width="240" height="160".\n' +
      '- Keep the main anchor geometry fixed across all 3 frames and animate a clear subtle motion (pulsing signal, moving indicator, orbiting dot, shifting bars, or gentle wave) so the loop feels alive when cycled every 500ms.\n' +
      '- Use harmonious editorial tones with consistent stroke weights and clear readability on both light and dark themes.\n' +
      '- Return ONLY the 3 <svg ...>...</svg> blocks with no prose.',
  },
  {
    id: 'article-summary',
    name: 'Write Article Summary',
    kind: 'frontmatter',
    field: 'summary',
    builtin: true,
    prompt:
      'Write a concise 1-2 sentence encyclopedia-style summary for the article "{{title}}".\n' +
      'Content:\n{{text}}\n\n' +
      'Return ONLY the plain summary sentence(s) with no quotes, markdown formatting, or prefix.',
  },
  {
    id: 'article-tags',
    name: 'Suggest Article Tags',
    kind: 'frontmatter',
    field: 'tags',
    builtin: true,
    prompt:
      'Suggest 3 to 5 concise lowercase tags (kebab-case when multi-word) for the article "{{title}}".\n' +
      'Content:\n{{text}}\n\n' +
      'Return ONLY a comma-separated list of tags (no # symbols, no bullet points, no explanation).',
  },
  {
    id: 'draft-section-note',
    name: 'Draft Key Takeaways Here',
    kind: 'insert-markdown',
    builtin: true,
    prompt:
      'Write a concise, high-signal Markdown callout or 3-bullet key takeaways block for "{{title}}" (section: "{{section}}").\n' +
      'Context:\n{{text}}\n\n' +
      'Return ONLY the Markdown to insert, with no wrapping code fence or preamble.',
  },
  {
    id: 'polish-selection',
    name: 'Polish Selection',
    kind: 'replace-selection',
    builtin: true,
    prompt:
      'Tighten and clarify the following excerpt from "{{title}}" while preserving its meaning, tone, and Markdown formatting.\n' +
      'Selection:\n{{selection}}\n\n' +
      'Return ONLY the revised Markdown text with no commentary.',
  },
];

export function cloneBuiltinTasks(): LlmTask[] {
  return BUILTIN_LLM_TASKS.map((t) => ({ ...t }));
}

const VALID_KINDS = new Set<LlmTaskKind>(['svg-icon', 'svg-cycle', 'insert-markdown', 'replace-selection', 'frontmatter']);

/** Cleans persisted or user-submitted tasks, preserving valid custom tasks and filling defaults when empty. */
export function cleanTasks(raw: unknown): LlmTask[] {
  if (!Array.isArray(raw)) return cloneBuiltinTasks();
  const seen = new Set<string>();
  const out: LlmTask[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 100) : '';
    const kind = typeof obj.kind === 'string' && VALID_KINDS.has(obj.kind as LlmTaskKind) ? (obj.kind as LlmTaskKind) : null;
    const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim().slice(0, 8000) : '';
    if (!id || !name || !kind || !prompt || seen.has(id)) continue;
    seen.add(id);
    const field = typeof obj.field === 'string' && obj.field.trim() ? obj.field.trim().slice(0, 60) : undefined;
    const model = typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim().slice(0, 160) : undefined;
    out.push({
      id,
      name,
      kind,
      ...(field ? { field } : {}),
      prompt,
      ...(model ? { model } : {}),
      ...(obj.builtin === true ? { builtin: true } : {}),
    });
  }
  return out.length > 0 ? out : cloneBuiltinTasks();
}

export function systemPromptFor(kind: LlmTaskKind): string {
  switch (kind) {
    case 'svg-icon':
      return 'You are an expert editorial SVG icon designer. Output strictly one valid, standalone <svg>...</svg> element with explicit xmlns and viewBox, and no scripts or external references.';
    case 'svg-cycle':
      return 'You are an expert editorial SVG animator. Output strictly 3 valid, standalone <svg>...</svg> frames sharing one viewBox that loop smoothly when cycled, with no scripts or external references.';
    case 'frontmatter':
      return 'You are a concise encyclopedia editor. Output only the requested value with no commentary or code fences.';
    case 'replace-selection':
      return 'You are a precise Markdown copy editor. Output only the revised text with no commentary or wrapping quotes.';
    case 'insert-markdown':
      return 'You are a thoughtful technical writer. Output clean Markdown ready to paste directly into a note, with no preamble.';
  }
}

const MAX_CONTEXT_CHARS = 6000;

export function renderTaskPrompt(task: LlmTask, ctx: LlmTaskContext): string {
  const clippedText = ctx.text.trim().slice(0, MAX_CONTEXT_CHARS);
  const clippedSel = (ctx.selection ?? '').trim().slice(0, MAX_CONTEXT_CHARS);
  const vars: Record<string, string> = {
    title: ctx.title.trim() || 'Untitled',
    section: ctx.section?.trim() || (ctx.part === 'infobox' ? 'Article Infobox' : 'Lead'),
    part: ctx.part,
    text: clippedText || ctx.title,
    selection: clippedSel || clippedText,
  };
  let rendered = task.prompt.replace(/\{\{\s*(title|section|part|text|selection)\s*\}\}/g, (_, k: string) => vars[k] ?? '');
  if (ctx.extraPrompt?.trim()) {
    rendered += `\n\nAdditional guidance:\n${ctx.extraPrompt.trim()}`;
  }
  return rendered;
}
