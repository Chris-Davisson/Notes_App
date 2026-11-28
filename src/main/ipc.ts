import { ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { EventChannel, EventMap, InvokeArgs, InvokeChannel, InvokeResult, SendChannel, SendMap } from '../contracts/ipc';

/**
 * Typed IPC for main-process blocks. Handlers answer only the app's own top-level
 * frame (ported from StrataCanvas): a frame inside the page can never call them.
 */
let mainWindow: BrowserWindow | null = null;

export function setIpcWindow(win: BrowserWindow | null): void {
  mainWindow = win;
}

/** True only for the app window's own top-level frame. Compares ids, not object identity. */
function fromAppFrame(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const frame = event.senderFrame;
  return event.sender.id === mainWindow.webContents.id && frame !== null && frame.parent === null;
}

export function handle<C extends InvokeChannel>(
  channel: C,
  fn: (...args: InvokeArgs<C>) => InvokeResult<C> | Promise<InvokeResult<C>>,
): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromAppFrame(event)) throw new Error(`IPC ${channel} rejected: unexpected sender`);
    return fn(...(args as InvokeArgs<C>));
  });
}

export function onSend<C extends SendChannel>(channel: C, fn: (...payload: SendMap[C]) => void): () => void {
  const listener = (event: IpcMainEvent, ...payload: unknown[]) => {
    if (fromAppFrame(event)) fn(...(payload as SendMap[C]));
  };
  ipcMain.on(channel, listener);
  return () => ipcMain.removeListener(channel, listener);
}

export function emit<C extends EventChannel>(channel: C, ...payload: EventMap[C]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...payload);
}
