export type SyncDirection = 'pull' | 'push' | 'now';

export type SyncAction =
  | { kind: 'listen'; address: string }
  | { kind: 'pause' | SyncDirection }
  | { kind: 'host'; address: string }
  | { kind: 'pair'; code: string }
  | { kind: 'createCloud' | 'joinCloud' | 'disconnect' | 'copyCode' };

export interface SyncStatus {
  mode: 'off' | 'host' | 'pair' | 'cloud';
  addresses: string[];
  destination?: string;
  listening?: boolean;
  discovery?: boolean;
  direction?: SyncDirection;
  busy: boolean;
  last?: number;
  changes?: { pushed: number; pulled: number; conflicts: string[] };
  error?: string;
}

export type CloneSource = { kind: 'network'; code: string } | { kind: 'cloud' };

export interface NearbyDevice {
  id: string;
  name: string;
  fingerprint: string;
}

export interface NearbyStatus {
  enabled: boolean;
  self?: NearbyDevice;
  devices: NearbyDevice[];
  error?: string;
}

export type NearbyItem = { kind: 'text'; text: string } | { kind: 'file'; path: import('./paths').WsPath };

export interface SyncInvoke {
  'nearby:status': { args: []; result: NearbyStatus };
  'nearby:discover': { args: [enabled: boolean]; result: NearbyStatus };
  'nearby:send': { args: [sessionId: string | null, device: string, item: NearbyItem]; result: boolean };
  'sync:clone': { args: [sessionId: string | null, source: CloneSource]; result: void };
  'sync:status': { args: [sessionId: string]; result: SyncStatus };
  'sync:action': { args: [sessionId: string, action: SyncAction]; result: SyncStatus };
}

export interface SyncEvents {
  'nearby:changed': [status: NearbyStatus];
  'sync:changed': [sessionId: string, status: SyncStatus];
}
