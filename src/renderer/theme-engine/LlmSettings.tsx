import { useEffect, useRef, useState } from 'react';
import type { LlmConfig, LlmProvider, LlmTask, LlmTaskKind } from '../../contracts/llm';
import {
  cloneBuiltinTasks,
  DEFAULT_OLLAMA_URL,
  DEFAULT_OPENAI_URL,
  DEFAULT_SVG_DIR,
  defaultBaseUrlFor,
  TASK_KINDS,
} from '../../shared/llm/tasks';
import { parseTaskMarkdown, taskMarkdown } from '../../shared/llm/task-markdown';
import { isSafeFileName, toWsPath } from '../../shared/workspace-path';
import { api } from '../ipc';

const kindLabel = (kind: LlmTaskKind) => TASK_KINDS.find((k) => k.value === kind)?.label ?? kind;

/**
 * Settings → AI: local Ollama / OpenAI-compatible LLM connection and reusable
 * task prompts (SVG icon generation, animated SVGs, frontmatter helpers, and
 * custom user tasks). All network calls run in main (`src/main/llm`).
 */
/** Main sends a saved key only to the server (scheme, host, port) it was saved with. */
function sameServer(draft: string, saved: string): boolean {
  try {
    return new URL(draft.trim() || saved).origin === new URL(saved).origin;
  } catch {
    return false;
  }
}

export function LlmSettings({ sessionId, onRefreshTree }: { sessionId: string; onRefreshTree: (() => Promise<void>) | undefined }) {
  const picker = useRef<HTMLInputElement>(null);
  const [exportId, setExportId] = useState('');
  const [destination, setDestination] = useState('');
  const [fileNotice, setFileNotice] = useState('');
  const [config, setConfig] = useState<LlmConfig | null>(null);
  const [provider, setProvider] = useState<LlmProvider>('ollama');
  const [baseUrl, setBaseUrl] = useState(DEFAULT_OLLAMA_URL);
  const [model, setModel] = useState('');
  const [svgDir, setSvgDir] = useState(DEFAULT_SVG_DIR);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskDraft, setTaskDraft] = useState<LlmTask | null>(null);

  const syncFromConfig = (cfg: LlmConfig) => {
    setConfig(cfg);
    setProvider(cfg.provider);
    setBaseUrl(cfg.baseUrl);
    setModel(cfg.model);
    setSvgDir(cfg.svgDir);
  };

  useEffect(() => {
    let live = true;
    void api
      .invoke('llm:getConfig')
      .then((cfg) => {
        if (live) syncFromConfig(cfg);
      })
      .catch(() => {});
    const off = api.on('llm:changed', (cfg) => {
      if (live) syncFromConfig(cfg);
    });
    return () => {
      live = false;
      off();
    };
  }, []);

  const onProviderChange = (next: LlmProvider) => {
    setProvider(next);
    const trimmed = baseUrl.trim().replace(/\/+$/, '');
    if (!trimmed || trimmed === DEFAULT_OLLAMA_URL || trimmed === DEFAULT_OPENAI_URL) {
      setBaseUrl(defaultBaseUrlFor(next));
    }
    setModels([]);
    setStatus(null);
  };

  const saveConnection = async (overrides?: { model?: string; clearApiKey?: boolean }) => {
    setSaving(true);
    setStatus(null);
    try {
      const nextModel = overrides?.model ?? model;
      const saved = await api.invoke('llm:saveConfig', {
        provider,
        baseUrl: baseUrl.trim() || defaultBaseUrlFor(provider),
        model: nextModel.trim(),
        svgDir: svgDir.trim(),
        ...(overrides?.clearApiKey ? { apiKey: null } : apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });
      syncFromConfig(saved);
      setApiKeyDraft('');
      setStatus({ kind: 'ok', text: saved.model ? `Saved (${saved.provider} · ${saved.model}).` : 'Connection saved. Pick or enter a model to run tasks.' });
    } catch (err) {
      setStatus({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const testAndLoadModels = async () => {
    setTesting(true);
    setStatus(null);
    try {
      const res = await api.invoke('llm:listModels', {
        provider,
        baseUrl: baseUrl.trim() || defaultBaseUrlFor(provider),
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });
      if (!res.ok) {
        setModels([]);
        setStatus({ kind: 'err', text: res.error ?? 'Could not reach LLM endpoint.' });
        return;
      }
      setModels(res.models);
      if (res.models.length === 0) {
        setStatus({
          kind: 'info',
          text:
            provider === 'ollama'
              ? 'Connected to Ollama, but no models are installed yet (run `ollama pull qwen3:8b` or another model).'
              : 'Connected, but the endpoint returned an empty model list. You can still enter a model name manually.',
        });
        return;
      }
      const chosen = model.trim() && res.models.includes(model.trim()) ? model.trim() : model.trim() || res.models[0]!;
      setModel(chosen);
      await saveConnection({ model: chosen });
      setStatus({ kind: 'ok', text: `Connected — loaded ${res.models.length} model${res.models.length === 1 ? '' : 's'}. Active: ${chosen}.` });
    } catch (err) {
      setStatus({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
    }
  };

  const saveTasks = async (nextTasks: LlmTask[], notice?: string) => {
    setSaving(true);
    try {
      const saved = await api.invoke('llm:saveConfig', { tasks: nextTasks });
      syncFromConfig(saved);
      if (notice) setStatus({ kind: 'ok', text: notice });
      return true;
    } catch (err) {
      setStatus({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const importTask = async (file: File) => {
    setSaving(true);
    try {
      if (!/\.(md|markdown)$/i.test(file.name) || file.size > 64 * 1024) throw new Error('Choose a Markdown task up to 64 KB.');
      setExportId('');
      const draft = parseTaskMarkdown(await file.text(), 'custom-' + crypto.randomUUID());
      startEditTask(draft);
      setFileNotice('Review the prompt and output action. Save task adds a new copy to your settings.');
    } catch (error) {
      setFileNotice(error instanceof Error ? error.message : 'Could not read the task.');
    } finally { setSaving(false); }
  };

  const exportTask = async (task: LlmTask) => {
    const path = destination.trim();
    if (!/\.(md|markdown)$/i.test(path) || !path.split('/').every(part => isSafeFileName(part) && !part.startsWith('.'))) {
      setFileNotice('Enter a relative Markdown path in an existing workspace folder.');
      return;
    }
    setSaving(true);
    try {
      const result = await api.invoke('fs:createFile', toWsPath(path), taskMarkdown(task), sessionId);
      if (!result.ok) {
        setFileNotice(result.reason === 'exists' ? 'File already exists. Choose another name.' : 'Check the folder and file name, then try again.');
        return;
      }
      setExportId('');
      setFileNotice('Saved ' + path + ' in this workspace.');
      await onRefreshTree?.().catch(() => setFileNotice('Saved ' + path + '. Refresh the file tree to see it.'));
    } catch {
      setFileNotice('Could not export this task. Check the workspace and destination.');
    } finally { setSaving(false); }
  };

  const startEditTask = (task: LlmTask) => {
    setExportId('');
    setFileNotice('');
    setEditingTaskId(task.id);
    setTaskDraft({ ...task });
  };

  const startNewTask = () => {
    const id = `custom-${Date.now().toString(36)}`;
    const draft: LlmTask = {
      id,
      name: 'New AI Task',
      kind: 'insert-markdown',
      prompt: 'For "{{title}}" (section: "{{section}}"):\n{{text}}\n\nWrite a concise Markdown addition.',
    };
    startEditTask(draft);
  };

  const commitTaskDraft = async () => {
    if (!config || !taskDraft) return;
    setFileNotice('');
    const clean: LlmTask = {
      ...taskDraft,
      name: taskDraft.name.trim() || 'Untitled Task',
      prompt: taskDraft.prompt.trim(),
      field: taskDraft.kind === 'frontmatter' ? (taskDraft.field?.trim() || 'summary') : undefined,
      model: taskDraft.model?.trim() || undefined,
    };
    if (!clean.prompt) {
      setStatus({ kind: 'err', text: 'Task prompt cannot be empty.' });
      return;
    }
    const exists = config.tasks.some((t) => t.id === clean.id);
    const nextTasks = exists ? config.tasks.map((t) => (t.id === clean.id ? clean : t)) : [...config.tasks, clean];
    if (!await saveTasks(nextTasks, `Saved task "${clean.name}".`)) return;
    setEditingTaskId(null);
    setTaskDraft(null);
  };

  const deleteTask = async (id: string) => {
    if (!config || config.tasks.length <= 1) return;
    const nextTasks = config.tasks.filter((t) => t.id !== id);
    if (editingTaskId === id) {
      setEditingTaskId(null);
      setTaskDraft(null);
    }
    await saveTasks(nextTasks, 'Removed task.');
  };

  const resetBuiltins = async () => {
    if (!config) return;
    const customs = config.tasks.filter((t) => !t.builtin);
    await saveTasks([...cloneBuiltinTasks(), ...customs], 'Restored default built-in tasks.');
    setEditingTaskId(null);
    setTaskDraft(null);
  };

  const tasks = config?.tasks ?? [];
  const isNewDraft = Boolean(taskDraft && !tasks.some((t) => t.id === taskDraft.id));

  return (
    <div className="settings__llm" data-testid="llm-settings">
      <section className="settings__section settings__section--wide">
        <div className="settings__banner-head">
          <h2 className="settings__heading">Local LLM API (Ollama &amp; OpenAI-compatible)</h2>
          {config?.model && <span className="settings__pill">{config.model}</span>}
        </div>
        <p className="settings__note">
          Connect a local Ollama server or any OpenAI-compatible endpoint to run reusable one-click tasks — like right-clicking an article section to generate an SVG icon and insert it directly into that part. Requests run only from the main process when you trigger a task.
        </p>

        <label className="settings__row">
          <span>Provider</span>
          <select
            data-testid="llm-provider"
            value={provider}
            onChange={(e) => onProviderChange(e.target.value as LlmProvider)}
          >
            <option value="ollama">Ollama (local)</option>
            <option value="openai">OpenAI-compatible (LM Studio, vLLM, OpenRouter…)</option>
          </select>
        </label>

        <label className="settings__row">
          <span>Endpoint URL</span>
          <input
            type="text"
            data-testid="llm-base-url"
            value={baseUrl}
            placeholder={defaultBaseUrlFor(provider)}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </label>

        <label className="settings__row">
          <span>API Key (optional)</span>
          <input
            type="password"
            data-testid="llm-api-key"
            value={apiKeyDraft}
            placeholder={!config?.hasApiKey ? 'Leave blank for local Ollama'
              : sameServer(baseUrl, config.baseUrl) ? 'Saved in app data — type to replace'
                : 'The saved key is only sent to its own server. Type a key for this one.'}
            onChange={(e) => setApiKeyDraft(e.target.value)}
          />
          {config?.hasApiKey && (
            <button
              type="button"
              className="settings__link"
              disabled={saving}
              onClick={() => void saveConnection({ clearApiKey: true })}
            >
              Clear
            </button>
          )}
        </label>

        {models.length > 0 && (
          <label className="settings__row">
            <span>Available models</span>
            <select
              data-testid="llm-model-select"
              value={models.includes(model) ? model : ''}
              onChange={(e) => {
                const picked = e.target.value;
                setModel(picked);
                if (picked) void saveConnection({ model: picked });
              }}
            >
              {!models.includes(model) && <option value="">Choose a model…</option>}
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="settings__row">
          <span>Default model</span>
          <input
            type="text"
            data-testid="llm-model"
            value={model}
            placeholder={provider === 'ollama' ? 'e.g. qwen3:8b, llama3.2, gemma3' : 'e.g. gpt-4o-mini or local model id'}
            onChange={(e) => setModel(e.target.value)}
          />
        </label>

        <label className="settings__row">
          <span>Generated SVG folder</span>
          <input
            type="text"
            data-testid="llm-svg-dir"
            value={svgDir}
            placeholder={DEFAULT_SVG_DIR}
            onChange={(e) => setSvgDir(e.target.value)}
          />
        </label>
        <p className="settings__note">
          Generated SVGs are filed by article under <code>{svgDir.trim() ? `${svgDir.trim().replace(/^\/+|\/+$/g, '')}/<article>/` : '<same folder as note>'}</code> using relative Markdown links. Leave blank to save beside the note.
        </p>

        <div className="settings__actions">
          <button
            type="button"
            className="settings__btn settings__btn--primary"
            data-testid="llm-test"
            disabled={testing || saving}
            onClick={() => void testAndLoadModels()}
          >
            {testing ? 'Connecting…' : 'Test & Load Models'}
          </button>
          <button
            type="button"
            className="settings__btn"
            data-testid="llm-save"
            disabled={testing || saving}
            onClick={() => void saveConnection()}
          >
            {saving ? 'Saving…' : 'Save connection'}
          </button>
        </div>

        {status && (
          <p
            className={`settings__note${status.kind === 'err' ? ' settings__sync-error' : status.kind === 'ok' ? ' settings__llm-ok' : ''}`}
            role="status"
            data-testid="llm-status"
          >
            {status.text}
          </p>
        )}
      </section>

      <section className="settings__section settings__section--wide" data-testid="llm-tasks">
        <div className="settings__banner-head">
          <h2 className="settings__heading">Reusable AI Tasks</h2>
          <div className="settings__actions">
            <input hidden ref={picker} type="file" accept=".md,.markdown" data-testid="llm-task-file"
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void importTask(file);
              }} />
            <button type="button" className="settings__btn" disabled={saving || !!taskDraft || !config} onClick={() => picker.current?.click()}>
              Import Markdown
            </button>
            <button type="button" className="settings__btn" disabled={saving || !!taskDraft} data-testid="llm-add-task" onClick={startNewTask}>
              + Add task
            </button>
            <button type="button" className="settings__link" disabled={saving} onClick={() => void resetBuiltins()}>
              Reset built-ins
            </button>
          </div>
        </div>
        <p className="settings__note">
          Right-click any article section, infobox, or editable note — or open the Command Palette — to run these tasks. Prompts can use <code>{'{{title}}'}</code>, <code>{'{{section}}'}</code>, <code>{'{{part}}'}</code>, <code>{'{{text}}'}</code>, and <code>{'{{selection}}'}</code>.
        </p>

        {!exportId && fileNotice && <p className="settings__note" role="status">{fileNotice}</p>}
        <div className="settings__llm-list">
          {isNewDraft && taskDraft && (
            <div className="settings__llm-card" data-testid="llm-task-new">
              <div className="settings__llm-card-head">
                <strong>Review task</strong>
              </div>
              <TaskEditor
                draft={taskDraft}
                saving={saving}
                onChange={setTaskDraft}
                onSave={() => void commitTaskDraft()}
                onCancel={() => {
                  setFileNotice('');
                  setEditingTaskId(null);
                  setTaskDraft(null);
                }}
              />
            </div>
          )}
          {tasks.map((task) => {
            const isEditing = editingTaskId === task.id && taskDraft;
            return (
              <div key={task.id} className="settings__llm-card" data-testid={`llm-task-${task.id}`}>
                <div className="settings__llm-card-head">
                  <div className="settings__llm-card-meta">
                    <strong>{task.name}</strong>
                    <span className="settings__pill">{kindLabel(task.kind)}</span>
                    {task.field && <span className="settings__llm-tag">{task.field}</span>}
                    {task.model && <span className="settings__llm-tag">{task.model}</span>}
                  </div>
                  <div className="settings__keymap-controls">
                    <button
                      type="button"
                      className="settings__btn"
                      onClick={() => (isEditing ? (setEditingTaskId(null), setTaskDraft(null)) : startEditTask(task))}
                    >
                      {isEditing ? 'Close' : 'Edit'}
                    </button>
                    <button type="button" className="settings__link" disabled={saving || !!taskDraft}
                      onClick={() => {
                        setFileNotice('');
                        setExportId(task.id);
                        setDestination(task.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() + '.md');
                      }}>Export Markdown</button>
                    {tasks.length > 1 && (
                      <button
                        type="button"
                        className="settings__link"
                        disabled={saving}
                        onClick={() => void deleteTask(task.id)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
                {exportId === task.id && (
                  <form className="settings__llm-editor" onSubmit={event => { event.preventDefault(); void exportTask(task); }}>
                    <label className="settings__row">
                      <span>Workspace path</span>
                      <input type="text" value={destination} onChange={event => setDestination(event.target.value)} />
                    </label>
                    <p className="settings__note" role="status">{fileNotice || 'Creates a new file with the prompt and task options. Existing files stay unchanged.'}</p>
                    <div className="settings__actions">
                      <button type="submit" className="settings__btn settings__btn--primary" disabled={saving}>Save Markdown</button>
                      <button type="button" className="settings__btn" onClick={() => { setExportId(''); setFileNotice(''); }}>Cancel</button>
                    </div>
                  </form>
                )}
                {isEditing && (
                  <TaskEditor
                    draft={taskDraft}
                    saving={saving}
                    onChange={setTaskDraft}
                    onSave={() => void commitTaskDraft()}
                    onCancel={() => {
                      setEditingTaskId(null);
                      setTaskDraft(null);
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function TaskEditor({
  draft,
  saving,
  onChange,
  onSave,
  onCancel,
}: {
  draft: LlmTask;
  saving: boolean;
  onChange(next: LlmTask): void;
  onSave(): void;
  onCancel(): void;
}) {
  return (
    <div className="settings__llm-editor">
      <label className="settings__row">
        <span>Task name</span>
        <input
          type="text"
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </label>
      <label className="settings__row">
        <span>Output action</span>
        <select
          value={draft.kind}
          onChange={(e) => onChange({ ...draft, kind: e.target.value as LlmTaskKind })}
        >
          {TASK_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label} — {k.description}
            </option>
          ))}
        </select>
      </label>
      {draft.kind === 'frontmatter' && (
        <label className="settings__row">
          <span>Property key</span>
          <input
            type="text"
            value={draft.field ?? ''}
            placeholder="e.g. summary, tags, category"
            onChange={(e) => onChange({ ...draft, field: e.target.value })}
          />
        </label>
      )}
      <label className="settings__row">
        <span>Model override</span>
        <input
          type="text"
          value={draft.model ?? ''}
          placeholder="Leave blank to use default model"
          onChange={(e) => onChange({ ...draft, model: e.target.value })}
        />
      </label>
      <label className="settings__llm-prompt">
        <span>Prompt template</span>
        <textarea
          rows={6}
          value={draft.prompt}
          onChange={(e) => onChange({ ...draft, prompt: e.target.value })}
        />
      </label>
      <div className="settings__actions">
        <button type="button" className="settings__btn settings__btn--primary" disabled={saving} onClick={onSave}>
          Save task
        </button>
        <button type="button" className="settings__btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
