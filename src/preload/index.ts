import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS, type NotesApi } from '../contracts/ipc';

/**
 * The one bridge (VISION §5). Exposes exactly the channels declared in
 * src/contracts/ and holds no logic. Bundled to a single file: sandboxed
 * preloads cannot require local modules.
 */
function allowed(list: Record<string, true>, channel: string): void {
  if (!Object.hasOwn(list, channel)) throw new Error(`Unknown IPC channel: ${channel}`);
}

const api: NotesApi = {
  invoke: (channel, ...args) => {
    allowed(INVOKE_CHANNELS, channel);
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel, listener) => {
    allowed(EVENT_CHANNELS, channel);
    const wrapped = (_event: IpcRendererEvent, ...payload: unknown[]) =>
      (listener as (...p: unknown[]) => void)(...payload);
    ipcRenderer.on(channel, wrapped);
    return () => {
      ipcRenderer.removeListener(channel, wrapped);
    };
  },
  send: (channel, ...payload) => {
    allowed(SEND_CHANNELS, channel);
    ipcRenderer.send(channel, ...payload);
  },
};

contextBridge.exposeInMainWorld('notesApi', api);
