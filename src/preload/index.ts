import { DROP_IMAGE_LIMIT, type DropSource } from '../contracts/write-path';
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS, type NotesApi } from '../contracts/ipc';

/**
 * The one bridge (VISION §5). Exposes exactly the channels declared in
 * src/contracts/ and resolves dropped File objects here so native paths stay private. Sandboxed
 * preloads cannot require local modules.
 */
function allowed(list: Record<string, true>, channel: string): void {
  if (!Object.hasOwn(list, channel)) throw new Error(`Unknown IPC channel: ${channel}`);
}

const api: NotesApi = {
  invoke: (channel, ...args) => {
    allowed(INVOKE_CHANNELS, channel);
    if (channel === 'fs:importDrop') {
      const source = args[1] as DropSource;
      if (source.kind === 'native') {
        if (typeof source.file === 'string') throw new Error('A dropped file is required.');
        const file = source.file;
        const path = webUtils.getPathForFile(file);
        if (path) return ipcRenderer.invoke(channel, args[0], { kind: 'native', file: path, move: source.move }, args[2]);
        if (file.size > DROP_IMAGE_LIMIT) throw new Error('Dropped image exceeds 32 MB.');
        return file.arrayBuffer().then((data) => ipcRenderer.invoke(channel, args[0],
          { kind: 'bytes', name: file.name, bytes: new Uint8Array(data) }, args[2]));
      }
    }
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
