import type { WsPath } from './paths';

/**
 * Block: access (main). Granted folders and files, and workspace identity.
 * Every path-taking IPC handler checks a path against this block before using it.
 * Identity lives here because access already persists per-folder state in app data
 * (VISION Clarification 6, "Workspace identity").
 */
export interface WorkspaceInfo {
  /** Unique to this opening of a folder. Late work from a retired session cannot write into a new one. */
  sessionId: string;
  /** Random UUID assigned on first open; keys history, grants, and app state. */
  id: string;
  /** Folder name, for display only. */
  label: string;
}

export interface ReattachCandidate {
  workspaceId: string;
  label: string;
  lastOpenedMs: number;
}

export interface AccessInvoke {
  'access:openFolder': { args: [path: WsPath, target: 'terminal' | 'files', sessionId: string]; result: void };
  /** Shows the folder picker; grants and opens the chosen folder. Null when cancelled. */
  'access:openWorkspaceDialog': { args: []; result: WorkspaceInfo | null };
  /** Reopens the last workspace if its folder still exists. */
  'access:openLastWorkspace': { args: []; result: WorkspaceInfo | null };
  'access:getWorkspace': { args: []; result: WorkspaceInfo | null };
  /** Registered workspaces whose folders no longer exist, offered as Reattach History. */
  'access:listReattachCandidates': { args: []; result: ReattachCandidate[] };
  /** Binds the open (unregistered) folder to an existing workspace id. */
  'access:reattach': { args: [workspaceId: string]; result: WorkspaceInfo | null };
  /** Opens Notes App's own source repository as the active workspace for live self-editing. */
  'access:openSelfSource': { args: []; result: WorkspaceInfo | null };
}

export interface AccessEvents {
  'access:workspaceChanged': [workspace: WorkspaceInfo | null];
}
