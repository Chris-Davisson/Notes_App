import { app, BrowserWindow, clipboard, dialog } from 'electron';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { NearbyStatus } from '../../contracts/sync';
import { behavior } from '../../shared/config';
import type { Access } from '../access';
import { readJson, writeJsonAtomic } from '../app-data';
import { emit, handle } from '../ipc';
import { checkedPath, cloudWriter, location } from './folder';
import { startNearby } from './nearby';

export function registerNearby(access: Access, profile: string) {
  const preference = join(profile, 'nearby.json');
  let live: Awaited<ReturnType<typeof startNearby>> | undefined;
  let error: string | undefined;
  let generation = 0;
  let starting = false;

  const status = (): NearbyStatus => live?.status() ?? { enabled: false, devices: [], error };
  const changed = (update: NearbyStatus) => emit('nearby:changed', update);
  function close() {
    generation++;
    live?.close();
    live = undefined;
  }

  async function enable() {
    if (starting || live) return;
    const current = generation;
    starting = true;
    error = undefined;
    try {
      const service = await startNearby({
        name: hostname(), changed,
        async accept(sender, offer) {
          const win = BrowserWindow.getAllWindows()[0];
          if (!win || current !== generation) return null;
          const text = offer.kind === 'text';
          const answer = await dialog.showMessageBox(win, {
            type: 'question', message: text ? 'Copy incoming text to your clipboard?' : `Receive “${offer.name}”?`,
            detail: `From ${sender.name} · ${sender.fingerprint}\n${offer.size.toLocaleString()} bytes. Accept only if you recognize this device and expect this transfer.`,
            buttons: ['Decline', text ? 'Copy text' : 'Save as…'], defaultId: 0, cancelId: 0,
          });
          if (answer.response !== 1 || current !== generation) return null;
          if (text) return async bytes => clipboard.writeText(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
          const save = await dialog.showSaveDialog(win, {
            title: 'Save Nearby file under a new name', defaultPath: join(app.getPath('downloads'), offer.name),
          });
          if (save.canceled || !save.filePath || current !== generation) return null;
          const dir = await realpath(dirname(save.filePath));
          const name = checkedPath(basename(save.filePath).normalize('NFC'));
          const writer = cloudWriter(dir, async () => { throw new Error('Nearby cannot delete files.'); });
          return async bytes => {
            const result = await writer.syncFile(name, bytes, null);
            if (!result.ok) {
              dialog.showErrorBox('Could not save the received file', 'Choose an unused filename in a writable folder and send again.');
              throw new Error('Could not save file.');
            }
          };
        },
      });
      if (current !== generation) service.close();
      else live = service;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      starting = false;
      changed(status());
    }
  }

  handle('nearby:status', status);
  handle('nearby:discover', async enabled => {
    if (enabled === false) {
      close();
      error = undefined;
      await writeJsonAtomic(preference, false);
    } else if (enabled === true) {
      if (live?.networkChanged()) {
        close();
        await enable();
      } else if (live) live.refresh();
      else {
        const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
        if (!win) return status();
        const answer = await dialog.showMessageBox(win, {
          type: 'question', message: 'Make this computer visible to nearby Notes App users?',
          detail: 'Share this computer’s name on private local networks whenever Notes App is open. Each incoming file or text transfer asks for your approval. Turn Nearby off at any time.',
          buttons: ['Cancel', 'Enable Nearby'], defaultId: 0, cancelId: 0,
        });
        if (answer.response !== 1) return status();
        await enable();
        if (live) await writeJsonAtomic(preference, true);
      }
    }
    changed(status());
    return status();
  });

  handle('nearby:send', async (sessionId, device, item) => {
    const service = live;
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    if (!service || !win) throw new Error('Enable Nearby first.');
    const current = () => (access.workspace?.sessionId ?? null) === sessionId && live === service;
    if (!current()) throw new Error('Workspace changed.');
    let bytes: Buffer;
    let name = '';
    if (item.kind === 'file' && access.root && sessionId) {
      const root = access.root;
      const path = checkedPath(item.path);
      const file = await access.resolve(path);
      if (file !== await location(root, path)) throw new Error('Invalid file path.');
      const stat = await lstat(file);
      if (!stat.isFile() || stat.size > behavior('syncFileLimitBytes')) throw new Error('Choose a smaller regular file.');
      name = basename(file);
      bytes = await readFile(file);
    } else if (item.kind === 'text' && typeof item.text === 'string' && item.text.trim()) {
      bytes = Buffer.from(item.text);
    } else throw new Error('Select a saved file or enter text.');
    if (!current()) throw new Error('Workspace changed.');
    return service.send(device, { kind: item.kind, name, size: bytes.length }, bytes, async peer => {
      const answer = await dialog.showMessageBox(win, {
        type: 'question', message: `Send ${name ? '“' + name + '”' : 'text'} to ${peer.name}?`,
        detail: `Check that the other computer shows ${peer.fingerprint} in Nearby.\n${bytes.length.toLocaleString()} bytes`,
        buttons: ['Cancel', 'Send'], defaultId: 0, cancelId: 0,
      });
      return answer.response === 1 && current();
    });
  });

  return {
    async restore() {
      const current = generation;
      if (await readJson<boolean>(preference, false) === true && current === generation) await enable();
    },
    close,
  };
}
