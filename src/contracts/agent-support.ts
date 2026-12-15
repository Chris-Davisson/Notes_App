import type { WsPath } from './paths';
import type { MutationResult } from './write-path';

export type AgentMode = 'off' | 'read' | 'create' | 'edit';
export type AgentClient = 'codex' | 'claude';
export interface AgentInvoke {
  'agents:copyConfig': { args: [sessionId: string, client: AgentClient]; result: void };
  'agents:guide': { args: [sessionId: string]; result: MutationResult };
  'agents:status': { args: [sessionId: string]; result: AgentMode };
  'agents:mode': { args: [sessionId: string, mode: AgentMode]; result: AgentMode };
}
export interface AgentEvents {
  'agents:changed': [sessionId: string, status: AgentMode];
  'agents:saved': [sessionId: string, path: WsPath, created: boolean];
  'agents:check': [sessionId: string, requestId: string, paths: WsPath[]];
}
export interface AgentSends {
  'agents:checked': [sessionId: string, requestId: string, clean: boolean];
  'agents:active': [sessionId: string, path: WsPath | null];
}
