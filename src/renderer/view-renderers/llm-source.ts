import type { WsPath } from '../../contracts/paths';

export interface LlmEditorSnapshot {
  path: WsPath;
  from: number;
  to: number;
  selection: string;
  sectionHeading?: string;
  snippet: string;
}

const providers = new Map<string, () => LlmEditorSnapshot>();

/** Registers an active Markdown editor's live cursor/selection snapshot for AI tasks. */
export function registerLlmSource(viewKey: string, get: () => LlmEditorSnapshot): () => void {
  providers.set(viewKey, get);
  return () => {
    if (providers.get(viewKey) === get) providers.delete(viewKey);
  };
}

export function llmSource(viewKey: string | undefined, path: WsPath): LlmEditorSnapshot | undefined {
  if (!viewKey) return undefined;
  const snap = providers.get(viewKey)?.();
  return snap?.path === path ? snap : undefined;
}
