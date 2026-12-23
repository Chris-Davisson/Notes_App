import type { ViewMode } from './view-renderers';

/** Presentation only. Never consult this registry for file support, permissions or service lifetime. */
export const PRESETS = ['calm', 'standard', 'power'] as const;
type Preset = typeof PRESETS[number];
export type InterfacePreset = Preset | 'custom';

interface Feature {
  group: string;
  label: string;
  from: Preset;
  commands?: readonly string[];
  view?: ViewMode;
}

export const FEATURES = {
  showMarkdownToolbar: { group: 'Writing', label: 'Markdown formatting toolbar', from: 'calm' },
  showWordCount: { group: 'Writing', label: 'Word count', from: 'calm' },
  showPages: { group: 'Writing', label: 'New Notebook pages', from: 'calm' },
  showReader: { group: 'Writing', label: 'Reader', from: 'calm', view: 'reader' },
  showWiki: { group: 'Writing', label: 'Wiki articles', from: 'standard', view: 'article' },
  showDocs: { group: 'Writing', label: 'Interactive Docs', from: 'standard', view: 'docs' },
  showCanvas: { group: 'Organization', label: 'New Canvas boards', from: 'calm' },
  showKanban: { group: 'Organization', label: 'New Kanban boards', from: 'standard' },
  showMakeTask: { group: 'Organization', label: 'Make a linked task', from: 'standard', commands: ['makeTask'] },
  showLinksPanel: { group: 'Organization', label: 'Links panel', from: 'calm' },
  showProperties: { group: 'Organization', label: 'Add Property command', from: 'standard', commands: ['markdown.addProperty'] },
  showExternalChanges: { group: 'Workspace', label: 'External changes counter', from: 'calm' },
  showRecentOperations: { group: 'Workspace', label: 'Recent Operations', from: 'standard' },
  showBrokenReferences: { group: 'Workspace', label: 'Broken references', from: 'power', commands: ['openBrokenReferences'] },
  showSource: { group: 'Developer tools', label: 'Optional Text and Code views', from: 'power', view: 'code' },
  showNewFile: { group: 'Developer tools', label: 'New file by extension (including HTML)', from: 'power' },
  showCursorPosition: { group: 'Developer tools', label: 'Line and column', from: 'power' },
  showTerminalButton: { group: 'Developer tools', label: 'Terminal actions', from: 'power', commands: ['newTerminal'] },
  showSelfEdit: { group: 'Developer tools', label: 'Self-edit commands', from: 'power', commands: ['generateArchitectureCanvas', 'openSelfSource', 'selfRebuildAndReload'] },
  showAiTasks: { group: 'AI', label: 'AI task commands', from: 'power', commands: ['openLlmSettings'] },
  showContextButton: { group: 'AI', label: 'Context bundles', from: 'power', commands: ['copyContextBundle'] },
  showTokenCount: { group: 'AI', label: 'Token count (local o200k_base estimate)', from: 'power' },
  showSync: { group: 'Sharing', label: 'Workspace sync shortcuts', from: 'power' },
  showNearby: { group: 'Sharing', label: 'Nearby (always visible while active)', from: 'power' },
} as const satisfies Record<string, Feature>;

export type InterfacePart = keyof typeof FEATURES;
export const INTERFACE_PARTS = Object.keys(FEATURES) as InterfacePart[];
export type FeatureSettings = Partial<Record<InterfacePart, boolean>> & { interfacePreset?: InterfacePreset };
type Settings = FeatureSettings | null | undefined;

function partsFor(preset: Preset) {
  return Object.fromEntries(INTERFACE_PARTS.map(part =>
    [part, PRESETS.indexOf(FEATURES[part].from) <= PRESETS.indexOf(preset)])) as Record<InterfacePart, boolean>;
}
export const PRESET_PARTS = { calm: partsFor('calm'), standard: partsFor('standard'), power: partsFor('power') };

export function shows(settings: Settings, part: InterfacePart): boolean {
  const preset = settings?.interfacePreset ?? 'power';
  return preset === 'custom' ? settings?.[part] ?? true : PRESET_PARTS[preset][part];
}

// Always keep a basic note available, including when page creation is hidden.
export const CREATIONS = [
  { id: 'newNote', kind: 'md', label: 'Markdown note', menu: 'New Note', title: 'New Markdown Note', part: null },
  { id: 'newPage', kind: 'page', label: 'Notebook page', menu: 'New Page', title: 'New Notebook Page', part: 'showPages' },
  { id: 'newBoard', kind: 'canvas', label: 'Canvas board', menu: 'New Board', title: 'New Canvas Board', part: 'showCanvas' },
  { id: 'newArticle', kind: 'article', label: 'Wiki article', menu: 'New Article', title: 'New Wiki Article', part: 'showWiki' },
  { id: 'newKanban', kind: 'kanban', label: 'Kanban board', menu: 'New Kanban Board', title: 'New Kanban Board', part: 'showKanban' },
  { id: 'newFile', kind: 'file', label: 'New file', menu: 'New File', title: 'New File', part: 'showNewFile' },
] as const satisfies readonly { id: string; kind: string; label: string; menu: string; title: string; part: InterfacePart | null }[];

const commands = new Map<string, InterfacePart>();
const views = new Map<ViewMode, InterfacePart>();
for (const part of INTERFACE_PARTS) {
  const feature: Feature = FEATURES[part];
  for (const id of feature.commands ?? []) commands.set(id, part);
  if (feature.view) views.set(feature.view, part);
}
for (const { id, part } of CREATIONS) if (part) commands.set(id, part);

export function offersCommand(settings: Settings, id: string): boolean {
  const part = id.startsWith('llm:') ? 'showAiTasks' : commands.get(id);
  return !part || shows(settings, part);
}

export function offersView(settings: Settings, view: ViewMode): boolean {
  const part = views.get(view);
  return !part || shows(settings, part);
}
