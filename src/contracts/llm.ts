import type { WsPath } from './paths';

/**
 * Block: llm (main). Local and OpenAI-compatible LLM API connection (primarily
 * Ollama) plus reusable prompt tasks (SVG icon generation, animated SVG cycles,
 * Markdown drafting, selection polish, and article frontmatter helpers).
 *
 * All network calls run strictly in main (`ARCHITECTURE.md` §2). Credentials
 * stay in main's app-data config and are never sent back to the renderer.
 */

export type LlmProvider = 'ollama' | 'openai';

export type LlmTaskKind =
  | 'svg-icon'
  | 'svg-cycle'
  | 'insert-markdown'
  | 'replace-selection'
  | 'frontmatter';

export interface LlmTask {
  id: string;
  name: string;
  kind: LlmTaskKind;
  /** Frontmatter property name when `kind === 'frontmatter'` (e.g. `summary`, `tags`). */
  field?: string;
  /** Editable prompt template supporting `{{title}}`, `{{section}}`, `{{part}}`, `{{text}}`, `{{selection}}`. */
  prompt: string;
  /** Optional model override for this task (empty uses the default model). */
  model?: string;
  builtin?: boolean;
}

/** Sanitized configuration returned to the renderer (never carries raw `apiKey`). */
export interface LlmConfig {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  /** Workspace-relative base folder for generated SVGs (default `assets/svg`; empty saves beside the note). */
  svgDir: string;
  hasApiKey: boolean;
  tasks: LlmTask[];
}

/** Tasks that can run, with their own model or the default one. Menus offer only these, so none show before a model is set. */
export function tasksWithModel(config: { model: string; tasks: readonly LlmTask[] } | null | undefined): LlmTask[] {
  if (!config) return [];
  const fallback = config.model.trim();
  return config.tasks.filter((task) => Boolean(task.model?.trim() || fallback));
}

export interface LlmConfigPatch {
  provider?: LlmProvider;
  baseUrl?: string;
  model?: string;
  svgDir?: string;
  /** Omit to keep the saved key; pass `''` or `null` to clear; pass a non-empty string to replace. */
  apiKey?: string | null;
  tasks?: LlmTask[];
}

export interface LlmConnectionProbe {
  provider?: LlmProvider;
  baseUrl?: string;
  apiKey?: string | null;
}

export interface LlmModelsResult {
  ok: boolean;
  models: string[];
  error?: string;
}

/** Where on an article or note a task was triggered. */
export type LlmTargetPartKind = 'infobox' | 'lead' | 'section' | 'selection' | 'document';

export interface ArticlePartTarget {
  kind: 'infobox' | 'lead' | 'section';
  /** Heading text when `kind === 'section'`. */
  sectionHeading?: string;
  /** 0-based index among headings with the same normalized text. */
  headingOccurrence?: number;
  /** Plain text of the right-clicked block (paragraph/list/quote) inside the section or lead. */
  blockText?: string;
  /** True when the click landed directly on the heading itself (insert immediately beneath it). */
  clickedHeading?: boolean;
}

export interface LlmTaskInvocation {
  path: WsPath;
  taskId: string;
  target: ArticlePartTarget;
  context: LlmTaskContext;
  /** Human-readable destination description shown in confirmation toasts (e.g. `section "Overview"`). */
  targetLabel?: string;
  /** Optional direct range from an active Markdown editor (CodeMirror offsets). */
  selectionRange?: { from: number; to: number };
  /** The note's text when `selectionRange` was taken, so the range can follow edits made while the model works. */
  sourceText?: string;
}

export interface LlmTaskContext {
  title: string;
  part: LlmTargetPartKind;
  section?: string;
  /** Excerpt around the clicked part or note body. */
  text: string;
  /** Currently selected text, when any. */
  selection?: string;
  /** Optional custom instruction appended to the task prompt. */
  extraPrompt?: string;
}

export interface LlmRunRequest {
  requestId: string;
  taskId: string;
  context: LlmTaskContext;
}

export type LlmRunResult =
  | {
      ok: true;
      kind: LlmTaskKind;
      model: string;
      /** Cleaned text output (`insert-markdown`, `replace-selection`, scalar `frontmatter`). */
      text?: string;
      /** Cleaned tag/list output when `kind === 'frontmatter'` and `field === 'tags'`. */
      list?: string[];
      /** Frontmatter key when `kind === 'frontmatter'`. */
      field?: string;
      /** One sanitized SVG (`svg-icon`) or multiple frames (`svg-cycle`). */
      svgs?: string[];
      /** Suggested filename stem derived from title/section. */
      suggestedName?: string;
    }
  | {
      ok: false;
      cancelled?: boolean;
      error: string;
    };

export interface LlmInvoke {
  'llm:getConfig': { args: []; result: LlmConfig };
  'llm:saveConfig': { args: [patch: LlmConfigPatch]; result: LlmConfig };
  'llm:listModels': { args: [probe?: LlmConnectionProbe]; result: LlmModelsResult };
  'llm:runTask': { args: [request: LlmRunRequest]; result: LlmRunResult };
  'llm:cancel': { args: [requestId: string]; result: boolean };
}

export interface LlmEvents {
  'llm:changed': [config: LlmConfig];
}
