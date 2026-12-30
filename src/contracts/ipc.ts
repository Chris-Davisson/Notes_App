/**
 * The IPC registry. Every channel any process uses is declared in a block's
 * contract and merged here. The preload exposes exactly these channels.
 *
 * - Invoke: renderer → main request/response.
 * - Events: main → renderer push.
 * - Sends: renderer → main fire-and-forget.
 */
import type { SyncEvents, SyncInvoke } from './sync';
import type { AgentEvents, AgentInvoke, AgentSends } from './agent-support';
import type { AppEvents, AppInvoke, AppSends } from './app';
import type { AccessEvents, AccessInvoke } from './access';
import type { ScannerEvents, ScannerInvoke } from './workspace-scanner';
import type { WatcherEvents, WatcherInvoke } from './watcher';
import type { WritePathInvoke } from './write-path';
import type { HistoryEvents, HistoryInvoke } from './history';
import type { OperationEvents, OperationInvoke } from './operation-stack';
import type { ReferenceIndexEvents, ReferenceIndexInvoke } from './reference-index';
import type { SettingsEvents, SettingsInvoke } from './theme-engine';
import type { TerminalEvents, TerminalInvoke, TerminalSends } from './terminal';
import type { WebSandboxEvents, WebSandboxInvoke, WebSandboxSends } from './web-sandbox';
import type { TextIndexEvents, TextIndexInvoke } from './text-index';
import type { ContextBundlerInvoke } from './context-bundler';
import type { MediaProtocolInvoke } from './media-protocol';
import type { LlmEvents, LlmInvoke } from './llm';
import type { ScratchInvoke } from './scratch';

export type InvokeMap = ScratchInvoke & SyncInvoke & AgentInvoke & AppInvoke & AccessInvoke & ScannerInvoke & WatcherInvoke & WritePathInvoke & HistoryInvoke & OperationInvoke & ReferenceIndexInvoke & SettingsInvoke & WebSandboxInvoke & TerminalInvoke & TextIndexInvoke & ContextBundlerInvoke & MediaProtocolInvoke & LlmInvoke;
export type EventMap = SyncEvents & AgentEvents & AppEvents & AccessEvents & ScannerEvents & WatcherEvents & HistoryEvents & OperationEvents & ReferenceIndexEvents & SettingsEvents & WebSandboxEvents & TerminalEvents & TextIndexEvents & LlmEvents;
export type SendMap = AgentSends & AppSends & WebSandboxSends & TerminalSends;

export type InvokeChannel = keyof InvokeMap;
export type EventChannel = keyof EventMap;
export type SendChannel = keyof SendMap;
export type InvokeArgs<C extends InvokeChannel> = InvokeMap[C]['args'];
export type InvokeResult<C extends InvokeChannel> = InvokeMap[C]['result'];

/* Runtime allowlists. `satisfies` makes the compiler reject a missing or extra channel. */
export const INVOKE_CHANNELS = {
  'nearby:status': true,
  'nearby:discover': true,
  'nearby:send': true,
  'sync:clone': true,
  'sync:status': true,
  'sync:action': true,
  'agents:copyConfig': true,
  'agents:guide': true,
  'agents:status': true,
  'agents:mode': true,
  'scratch:open': true,
  'scratch:leave': true,
  'scratch:save': true,
  'app:getInfo': true,
  'app:checkUpdate': true,
  'appState:get': true,
  'appState:set': true,
  'app:selfStatus': true,
  'app:generateSelfCanvas': true,
  'app:selfBuild': true,
  'app:reloadRenderer': true,
  'access:openWorkspaceDialog': true,
  'access:openLastWorkspace': true,
  'access:openFolder': true,
  'access:getWorkspace': true,
  'access:listReattachCandidates': true,
  'access:reattach': true,
  'access:openSelfSource': true,
  'scanner:getEntries': true,
  'fs:readText': true,
  'fs:readPreview': true,
  'fs:pdfPages': true,
  'pdf:currentPage': true,
  'pdf:goToPage': true,
  'fs:readBytes': true,
  'fs:inspectArchive': true,
  'fs:readArchiveEntry': true,
  'fs:inspectSqlite': true,
  'fs:querySqlite': true,
  'fs:writeText': true,
  'fs:backUpDocument': true,
  'fs:importDrop': true,
  'fs:createFile': true,
  'fs:createFolder': true,
  'fs:copy': true,
  'fs:move': true,
  'fs:trash': true,
  'history:list': true,
  'history:readBlob': true,
  'history:listDeleted': true,
  'history:recordLocalUnsaved': true,
  'ops:move': true,
  'ops:trash': true,
  'ops:addTask': true,
  'ops:restore': true,
  'ops:list': true,
  'ops:undo': true,
  'ops:redo': true,
  'ops:repairReference': true,
  'search:query': true,
  'search:snippets': true,
  'search:retry': true,
  'watcher:state': true,
  'watcher:retry': true,
  'bundle:build': true,
  'bundle:copy': true,
  'refs:incoming': true,
  'refs:tasks': true,
  'refs:outgoing': true,
  'refs:boardNeighbours': true,
  'refs:planMove': true,
  'refs:broken': true,
  'settings:get': true,
  'settings:set': true,
  'settings:listThemes': true,
  'settings:saveTheme': true,
  'settings:deleteTheme': true,
  'web:mount': true,
  'web:mountInline': true,
  'web:unmount': true,
  'web:getPermissions': true,
  'web:setPermissions': true,
  'web:reapprove': true,
  'web:revokePermissions': true,
  'web:bridge': true,
  'terminal:start': true,
  'terminal:kill': true,
  'llm:getConfig': true,
  'llm:saveConfig': true,
  'llm:listModels': true,
  'llm:runTask': true,
  'llm:cancel': true,
} as const satisfies Record<InvokeChannel, true>;

export const EVENT_CHANNELS = {
  'app:flushBeforeClose': true,
  'nearby:changed': true,
  'sync:changed': true,
  'agents:changed': true,
  'agents:saved': true,
  'agents:check': true,
  'app:resume': true,
  'app:formatAction': true,
  'app:editAction': true,
  'app:llmTask': true,
  'access:workspaceChanged': true,
  'scanner:progress': true,
  'watcher:externalChanges': true,
  'watcher:state': true,
  'history:changed': true,
  'ops:changed': true,
  'search:ready': true,
  'search:failed': true,
  'refs:changed': true,
  'refs:movedOutside': true,
  'settings:changed': true,
  'web:changed': true,
  'web:key': true,
  'web:permissionsChanged': true,
  'web:workspaceFilesChanged': true,
  'web:fileWritten': true,
  'terminal:data': true,
  'terminal:exit': true,
  'llm:changed': true,
} as const satisfies Record<EventChannel, true>;

export const SEND_CHANNELS = {
  'agents:checked': true,
  'agents:active': true,
  'app:flushComplete': true,
  'app:workspaceShown': true,
  'app:nativeEdit': true,
  'web:overlay': true,
  'terminal:input': true,
  'terminal:resize': true,
} as const satisfies Record<SendChannel, true>;

/** The API the preload exposes on `window.notesApi`. */
export interface NotesApi {
  invoke<C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<InvokeResult<C>>;
  on<C extends EventChannel>(channel: C, listener: (...payload: EventMap[C]) => void): () => void;
  send<C extends SendChannel>(channel: C, ...payload: SendMap[C]): void;
}
