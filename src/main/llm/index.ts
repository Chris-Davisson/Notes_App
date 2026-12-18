import type {
  LlmConfig,
  LlmConfigPatch,
  LlmConnectionProbe,
  LlmModelsResult,
  LlmProvider,
  LlmRunRequest,
  LlmRunResult,
  LlmTask,
} from '../../contracts/llm';
import { cleanMarkdownOutput, cleanScalarOutput, parseTagsOutput } from '../../shared/llm/insert';
import { extractSvgs, svgFilenameStem } from '../../shared/llm/svg';
import {
  cleanSvgDir,
  cleanTasks,
  cloneBuiltinTasks,
  DEFAULT_SVG_DIR,
  defaultBaseUrlFor,
  renderTaskPrompt,
  systemPromptFor,
} from '../../shared/llm/tasks';
import { tasksWithModel } from '../../contracts/llm';
import { readJson, writeJsonAtomic } from '../app-data';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

interface StoredLlmConfig {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  svgDir: string;
  apiKey: string;
  tasks: LlmTask[];
}

export interface LlmServiceOptions {
  configFile: string;
  timeoutMs: () => number;
  fetchFn?: typeof fetch;
  onChanged?: (config: LlmConfig) => void;
}

/** Normalizes and validates an `http:` or `https:` base URL, stripping trailing slashes. */
export function normalizeBaseUrl(raw: string, provider: LlmProvider): string {
  const trimmed = raw.trim();
  if (!trimmed) return defaultBaseUrlFor(provider);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http:// or https:// endpoint URL.');
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Error('Only http:// and https:// endpoints are allowed.');
  }
  return url.toString().replace(/\/+$/, '');
}

/** Strips a trailing `/api` for Ollama so users can paste either `http://127.0.0.1:11434` or `.../api`. */
/** Whether two normalized endpoint URLs point at the same server (scheme, host and port). */
function sameServer(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

function ollamaRoot(baseUrl: string): string {
  return baseUrl.replace(/\/api$/i, '');
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('Response exceeded size limit.');
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('Response exceeded size limit.');
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
}

function toPublic(stored: StoredLlmConfig): LlmConfig {
  return {
    provider: stored.provider,
    baseUrl: stored.baseUrl,
    model: stored.model,
    svgDir: stored.svgDir,
    hasApiKey: stored.apiKey.length > 0,
    tasks: stored.tasks.map((t) => ({ ...t })),
  };
}

function cleanStored(raw: unknown): StoredLlmConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const provider: LlmProvider = obj.provider === 'openai' ? 'openai' : 'ollama';
  let baseUrl = defaultBaseUrlFor(provider);
  if (typeof obj.baseUrl === 'string' && obj.baseUrl.trim()) {
    try {
      baseUrl = normalizeBaseUrl(obj.baseUrl, provider);
    } catch {
      baseUrl = defaultBaseUrlFor(provider);
    }
  }
  const model = typeof obj.model === 'string' ? obj.model.trim().slice(0, 160) : '';
  let svgDir = DEFAULT_SVG_DIR;
  if (typeof obj.svgDir === 'string') {
    try {
      svgDir = cleanSvgDir(obj.svgDir);
    } catch {
      svgDir = DEFAULT_SVG_DIR;
    }
  }
  const apiKey = typeof obj.apiKey === 'string' ? obj.apiKey.trim().slice(0, 512) : '';
  const tasks = cleanTasks(obj.tasks);
  return { provider, baseUrl, model, svgDir, apiKey, tasks };
}

function formatFetchError(err: unknown, baseUrl: string, timedOut: boolean): string {
  if (timedOut) return `Request timed out waiting for ${baseUrl}. Try a smaller model or check the server.`;
  const msg = err instanceof Error ? err.message : String(err);
  if (/ECONNREFUSED|fetch failed/i.test(msg)) {
    return `Could not connect to ${baseUrl}. Make sure Ollama or your LLM server is running.`;
  }
  return msg;
}

/**
 * Block: llm (main). Owns local/OpenAI-compatible LLM configuration, model
 * discovery, task execution, cancellation, and output sanitization.
 */
export class LlmService {
  private cache: StoredLlmConfig | null = null;
  private loading: Promise<StoredLlmConfig> | null = null;
  private writes = Promise.resolve();
  private readonly inflight = new Map<string, AbortController>();
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: LlmServiceOptions) {
    this.fetchImpl = opts.fetchFn ?? fetch;
  }

  private async load(): Promise<StoredLlmConfig> {
    if (this.cache) return this.cache;
    // One read for overlapping first calls (startup and the renderer's first getConfig).
    this.loading ??= readJson<unknown>(this.opts.configFile, {}).then((raw) => {
      this.cache ??= cleanStored(raw);
      return this.cache;
    }).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /** Returns the current task list synchronously once loaded. */
  cachedTasks(): readonly LlmTask[] {
    return this.cache?.tasks ?? cloneBuiltinTasks();
  }

  /** The tasks the native context menu offers: only those with a model, and none before the config has loaded. */
  runnableTasks(): readonly LlmTask[] {
    return tasksWithModel(this.cache);
  }

  async getConfig(): Promise<LlmConfig> {
    return toPublic(await this.load());
  }

  saveConfig(patch: LlmConfigPatch): Promise<LlmConfig> {
    const run = this.writes.then(() => this.applyPatch(patch));
    this.writes = run.then(() => {}, () => {});
    return run;
  }

  private async applyPatch(patch: LlmConfigPatch): Promise<LlmConfig> {
    const current = await this.load();
    const provider: LlmProvider = patch.provider === 'openai' || patch.provider === 'ollama' ? patch.provider : current.provider;
    const baseUrl =
      patch.baseUrl !== undefined
        ? normalizeBaseUrl(patch.baseUrl, provider)
        : current.baseUrl;
    const model = patch.model !== undefined ? patch.model.trim().slice(0, 160) : current.model;
    const svgDir = patch.svgDir !== undefined ? cleanSvgDir(patch.svgDir) : current.svgDir;
    // A saved key belongs to the server it was entered for. Moving to another server drops it.
    const apiKey =
      patch.apiKey === undefined
        ? sameServer(baseUrl, current.baseUrl) ? current.apiKey : ''
        : patch.apiKey === null
          ? ''
          : patch.apiKey.trim().slice(0, 512);
    const tasks = patch.tasks !== undefined ? cleanTasks(patch.tasks) : current.tasks;
    const next: StoredLlmConfig = { provider, baseUrl, model, svgDir, apiKey, tasks };
    await writeJsonAtomic(this.opts.configFile, next, 0o600);
    this.cache = next;
    const pub = toPublic(next);
    this.opts.onChanged?.(pub);
    return pub;
  }

  async listModels(probe?: LlmConnectionProbe): Promise<LlmModelsResult> {
    const saved = await this.load();
    const provider: LlmProvider = probe?.provider === 'openai' || probe?.provider === 'ollama' ? probe.provider : saved.provider;
    let baseUrl: string;
    try {
      baseUrl = probe?.baseUrl !== undefined ? normalizeBaseUrl(probe.baseUrl, provider) : saved.baseUrl;
    } catch (err) {
      return { ok: false, models: [], error: err instanceof Error ? err.message : String(err) };
    }
    // Never send the saved key to a server the user hasn't saved it for.
    const apiKey =
      probe?.apiKey === undefined
        ? sameServer(baseUrl, saved.baseUrl) ? saved.apiKey : ''
        : probe.apiKey === null
          ? ''
          : probe.apiKey.trim();

    const endpoint = provider === 'ollama' ? `${ollamaRoot(baseUrl)}/api/tags` : `${baseUrl}/models`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const ac = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, this.opts.timeoutMs());

    try {
      const res = await this.fetchImpl(endpoint, { method: 'GET', headers, signal: ac.signal });
      if (!res.ok) {
        return { ok: false, models: [], error: `Server responded with HTTP ${res.status} (${res.statusText || 'error'}).` };
      }
      const text = await readBoundedText(res, MAX_RESPONSE_BYTES);
      const data = JSON.parse(text) as Record<string, unknown>;
      const models: string[] = [];
      if (provider === 'ollama' && Array.isArray(data.models)) {
        for (const m of data.models) {
          if (m && typeof m === 'object') {
            const name = (m as Record<string, unknown>).name ?? (m as Record<string, unknown>).model;
            if (typeof name === 'string' && name.trim()) models.push(name.trim());
          }
        }
      } else if (Array.isArray(data.data)) {
        for (const m of data.data) {
          if (m && typeof m === 'object' && typeof (m as Record<string, unknown>).id === 'string') {
            const id = ((m as Record<string, unknown>).id as string).trim();
            if (id) models.push(id);
          }
        }
      }
      return { ok: true, models: [...new Set(models)].sort((a, b) => a.localeCompare(b)) };
    } catch (err) {
      return { ok: false, models: [], error: formatFetchError(err, baseUrl, timedOut) };
    } finally {
      clearTimeout(timer);
    }
  }

  cancel(requestId: string): boolean {
    const ac = this.inflight.get(requestId);
    if (!ac) return false;
    ac.abort();
    this.inflight.delete(requestId);
    return true;
  }

  cancelAll(): void {
    for (const ac of this.inflight.values()) ac.abort();
    this.inflight.clear();
  }

  async runTask(req: LlmRunRequest): Promise<LlmRunResult> {
    const stored = await this.load();
    const task = stored.tasks.find((t) => t.id === req.taskId);
    if (!task) return { ok: false, error: `Unknown task "${req.taskId}".` };

    const model = (task.model?.trim() || stored.model.trim());
    if (!model) {
      return { ok: false, error: 'No LLM model configured yet. Open Settings → AI to pick an Ollama or OpenAI-compatible model.' };
    }

    const system = systemPromptFor(task.kind);
    const user = renderTaskPrompt(task, req.context);

    const ac = new AbortController();
    this.inflight.set(req.requestId, ac);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, this.opts.timeoutMs());

    try {
      const rawOutput = await this.chat(stored, model, system, user, ac.signal);
      return this.formatResult(task, model, req, rawOutput);
    } catch (err) {
      if (ac.signal.aborted && !timedOut) {
        return { ok: false, cancelled: true, error: 'Cancelled.' };
      }
      return { ok: false, error: formatFetchError(err, stored.baseUrl, timedOut) };
    } finally {
      clearTimeout(timer);
      this.inflight.delete(req.requestId);
    }
  }

  private async chat(
    stored: StoredLlmConfig,
    model: string,
    system: string,
    user: string,
    signal: AbortSignal,
  ): Promise<string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (stored.apiKey) headers.Authorization = `Bearer ${stored.apiKey}`;

    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];

    const isOllama = stored.provider === 'ollama';
    const endpoint = isOllama ? `${ollamaRoot(stored.baseUrl)}/api/chat` : `${stored.baseUrl}/chat/completions`;
    const body = isOllama
      ? { model, messages, stream: false, options: { temperature: 0.4 } }
      : { model, messages, stream: false, temperature: 0.4 };

    const res = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
    const text = await readBoundedText(res, MAX_RESPONSE_BYTES);
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text) as { error?: string | { message?: string } };
        if (typeof parsed.error === 'string') detail = parsed.error;
        else if (parsed.error?.message) detail = parsed.error.message;
      } catch {
        // Keep HTTP status fallback.
      }
      throw new Error(`LLM server error: ${detail}`);
    }

    const data = JSON.parse(text) as Record<string, unknown>;
    if (isOllama) {
      const msg = data.message as { content?: unknown } | undefined;
      if (typeof msg?.content === 'string') return msg.content;
      if (typeof data.response === 'string') return data.response;
      throw new Error('Ollama response did not contain message content.');
    }

    const choices = data.choices as { message?: { content?: unknown } }[] | undefined;
    const content = choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    throw new Error('API response did not contain completion content.');
  }

  private formatResult(task: LlmTask, model: string, req: LlmRunRequest, rawOutput: string): LlmRunResult {
    if (task.kind === 'svg-icon' || task.kind === 'svg-cycle') {
      const svgs = extractSvgs(rawOutput);
      if (svgs.length === 0) {
        return {
          ok: false,
          error: `Model "${model}" did not return a valid <svg> graphic. Try another model or tweak the task prompt in Settings → AI.`,
        };
      }
      const picked = task.kind === 'svg-icon' ? [svgs[0]!] : svgs.slice(0, 6);
      const suffix = req.context.part === 'infobox' ? 'icon' : task.kind === 'svg-cycle' ? 'anim' : 'icon';
      const suggestedName = svgFilenameStem(
        req.context.title,
        req.context.part === 'section' ? req.context.section : undefined,
        suffix,
      );
      return { ok: true, kind: task.kind, model, svgs: picked, suggestedName };
    }

    if (task.kind === 'frontmatter') {
      const field = task.field?.trim() || 'summary';
      if (field.toLowerCase() === 'tags' || field.toLowerCase() === 'aliases') {
        const list = parseTagsOutput(rawOutput);
        if (list.length === 0) return { ok: false, error: `Model "${model}" returned no ${field}.` };
        return { ok: true, kind: 'frontmatter', model, field, list };
      }
      const text = cleanScalarOutput(rawOutput);
      if (!text) return { ok: false, error: `Model "${model}" returned an empty ${field}.` };
      return { ok: true, kind: 'frontmatter', model, field, text };
    }

    const text = cleanMarkdownOutput(rawOutput);
    if (!text) return { ok: false, error: `Model "${model}" returned an empty response.` };
    return { ok: true, kind: task.kind, model, text };
  }
}
