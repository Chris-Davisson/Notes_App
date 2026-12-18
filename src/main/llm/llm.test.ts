import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LlmService, normalizeBaseUrl } from './index';

describe('main/llm', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'notes-llm-'));
  });

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('offers context-menu tasks only once a model is set, by default or per task', async () => {
    const svc = new LlmService({ configFile: join(dir, 'llm.json'), timeoutMs: () => 5000 });
    expect(svc.runnableTasks()).toEqual([]);
    const config = await svc.getConfig();
    expect(config.model).toBe('');
    expect(config.tasks.length).toBeGreaterThan(1);
    expect(svc.runnableTasks()).toEqual([]);
    const [first, ...rest] = config.tasks;
    await svc.saveConfig({ tasks: [{ ...first!, model: 'per-task' }, ...rest] });
    expect(svc.runnableTasks().map((task) => task.id)).toEqual([first!.id]);
    await svc.saveConfig({ model: 'local-model' });
    expect(svc.runnableTasks()).toHaveLength(config.tasks.length);
  });

  it('validates endpoint URLs and persists config with 0600 without exposing apiKey', async () => {
    const file = join(dir, 'llm.json');
    const svc = new LlmService({ configFile: file, timeoutMs: () => 5000 });

    expect(() => normalizeBaseUrl('file:///etc/passwd', 'ollama')).toThrow();
    expect(normalizeBaseUrl('http://127.0.0.1:11434/', 'ollama')).toBe('http://127.0.0.1:11434');

    const saved = await svc.saveConfig({
      provider: 'openai',
      baseUrl: 'http://127.0.0.1:1234/v1/',
      model: 'local-model',
      apiKey: 'secret-token-123',
    });

    expect(saved.provider).toBe('openai');
    expect(saved.baseUrl).toBe('http://127.0.0.1:1234/v1');
    expect(saved.svgDir).toBe('assets/svg');
    expect(saved.hasApiKey).toBe(true);
    expect('apiKey' in saved).toBe(false);

    // Custom svgDir saves cleanly, empty string clears it, and path traversal is rejected.
    expect((await svc.saveConfig({ svgDir: 'Media/Icons/' })).svgDir).toBe('Media/Icons');
    expect((await svc.saveConfig({ svgDir: '' })).svgDir).toBe('');
    await expect(svc.saveConfig({ svgDir: '../outside' })).rejects.toThrow();
    expect((await svc.saveConfig({ svgDir: 'assets/svg' })).svgDir).toBe('assets/svg');

    const onDisk = JSON.parse(await readFile(file, 'utf8')) as { apiKey: string };
    expect(onDisk.apiKey).toBe('secret-token-123');
    if (process.platform !== 'win32') {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }

    // Saving another field without apiKey preserves the stored secret; null clears it.
    const kept = await svc.saveConfig({ model: 'other-model' });
    expect(kept.hasApiKey).toBe(true);
    const cleared = await svc.saveConfig({ apiKey: null });
    expect(cleared.hasApiKey).toBe(false);
  });

  it('lists Ollama models and executes SVG icon generation + frontmatter tasks', async () => {
    const calls: { url: string; body?: unknown; auth?: string | null }[] = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        auth: headers.get('authorization'),
      });

      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'llama3.2:latest' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/chat')) {
        const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
        const userMsg = body.messages[1]?.content ?? '';
        const content = userMsg.includes('comma-separated')
          ? 'architecture, local-llm, notes'
          : '<think>designing</think>\n```svg\n<svg viewBox="0 0 128 128"><circle cx="64" cy="64" r="40" onclick="bad()" /></svg>\n```';
        return new Response(JSON.stringify({ message: { role: 'assistant', content } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const svc = new LlmService({
      configFile: join(dir, 'llm.json'),
      timeoutMs: () => 5000,
      fetchFn,
    });

    const listed = await svc.listModels({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/api' });
    expect(listed).toEqual({ ok: true, models: ['llama3.2:latest', 'qwen3:8b'] });
    expect(calls[0]!.url).toBe('http://127.0.0.1:11434/api/tags');

    await svc.saveConfig({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:8b' });

    const iconRes = await svc.runTask({
      requestId: 'req-1',
      taskId: 'generate-icon',
      context: { title: 'Mesh Radio', part: 'section', section: 'Antennas', text: 'Directional antenna array.' },
    });
    expect(iconRes.ok).toBe(true);
    if (iconRes.ok) {
      expect(iconRes.svgs).toHaveLength(1);
      expect(iconRes.svgs![0]).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(iconRes.svgs![0]).not.toContain('onclick');
      expect(iconRes.suggestedName).toBe('mesh-radio-antennas-icon');
    }

    const tagsRes = await svc.runTask({
      requestId: 'req-2',
      taskId: 'article-tags',
      context: { title: 'Mesh Radio', part: 'document', text: 'Local peer radio.' },
    });
    expect(tagsRes.ok).toBe(true);
    if (tagsRes.ok) {
      expect(tagsRes.field).toBe('tags');
      expect(tagsRes.list).toEqual(['architecture', 'local-llm', 'notes']);
    }
  });

  it('supports OpenAI-compatible endpoints and cancels in-flight requests cleanly', async () => {
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        const auth = new Headers(init?.headers).get('authorization');
        expect(auth).toBe('Bearer sk-test');
        return new Response(JSON.stringify({ data: [{ id: 'gpt-local' }] }), { status: 200 });
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    };

    const svc = new LlmService({
      configFile: join(dir, 'llm.json'),
      timeoutMs: () => 5000,
      fetchFn,
    });
    await svc.saveConfig({
      provider: 'openai',
      baseUrl: 'http://127.0.0.1:1234/v1',
      model: 'gpt-local',
      apiKey: 'sk-test',
    });

    const models = await svc.listModels();
    expect(models).toEqual({ ok: true, models: ['gpt-local'] });

    const pending = svc.runTask({
      requestId: 'cancel-me',
      taskId: 'generate-icon',
      context: { title: 'Test', part: 'infobox', text: 'Test' },
    });
    // Wait one microtask so fetch registers its abort listener.
    await Promise.resolve();
    await Promise.resolve();
    expect(svc.cancel('cancel-me')).toBe(true);
    const res = await pending;
    expect(res).toEqual({ ok: false, cancelled: true, error: 'Cancelled.' });
  });
  it('never sends the saved API key to a server it was not saved for', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const fetchFn: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), auth: new Headers(init?.headers).get('authorization') });
      return new Response(JSON.stringify({ data: [{ id: 'm' }] }), { status: 200 });
    };
    const svc = new LlmService({ configFile: join(dir, 'llm.json'), timeoutMs: () => 5000, fetchFn });
    await svc.saveConfig({ provider: 'openai', baseUrl: 'https://api.saved.test/v1', model: 'm', apiKey: 'sk-saved' });

    // Testing an unsaved endpoint without typing a key sends no key.
    await svc.listModels({ provider: 'openai', baseUrl: 'https://other.example/v1' });
    expect(seen.at(-1)).toEqual({ url: 'https://other.example/v1/models', auth: null });
    // The saved server (another path included) still gets it.
    await svc.listModels({ provider: 'openai', baseUrl: 'https://api.saved.test/v2' });
    expect(seen.at(-1)?.auth).toBe('Bearer sk-saved');

    // Saving another server without a new key drops the old one; a key typed for it is kept.
    expect((await svc.saveConfig({ baseUrl: 'https://other.example/v1' })).hasApiKey).toBe(false);
    expect((await svc.saveConfig({ baseUrl: 'https://other.example/v1', apiKey: 'sk-other' })).hasApiKey).toBe(true);
  });
});
