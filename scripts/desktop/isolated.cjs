/* eslint-disable @typescript-eslint/no-require-imports */
const { app } = require('electron');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const profile = process.env.NOTES_TEST_PROFILE;
if (!profile) throw new Error('Use npm run test:desktop to create a temporary profile.');
app.setPath('userData', profile);
app.setPath('sessionData', profile);
// The suites drive the full interface, so a profile starts as an existing
// Power install rather than a new Calm one (packaged-mac.mjs checks first runs).
const settingsFile = join(profile, 'settings.json');
if (!existsSync(settingsFile)) {
  require('node:fs').mkdirSync(profile, { recursive: true });
  require('node:fs').writeFileSync(settingsFile, JSON.stringify({ interfacePreset: 'power' }));
}
// Fail only a named fixture's last rename, independently of History writes.
// The marker lives outside the watched folders. No production hooks required.
if (process.env.NOTES_TEST_FAILURES === '1') {
  // Let the test type on both sides of a rename while the scanner reply is
  // outstanding. No fixed delay can reliably hit this window on every Mac.
  const { ipcMain } = require('electron');
  const handle = ipcMain.handle.bind(ipcMain);
  let holdListing = false;
  let slowCreateListing = false;
  ipcMain.handle = (channel, listener) => {
    if (channel === 'ops:move') return handle(channel, async (event, ...args) => {
      const result = await listener(event, ...args);
      if (result.ok && args[1] === 'Handover 4.page') {
        await new Promise((resolve) => app.once('test:deliver-move', resolve));
        holdListing = true;
      }
      return result;
    });
    if (channel === 'fs:createFile') return handle(channel, async (event, ...args) => {
      const result = await listener(event, ...args);
      if (result.ok && args[0] === 'Plain.txt') slowCreateListing = true;
      return result;
    });
    if (channel === 'scanner:getEntries') return handle(channel, async (event, ...args) => {
      // Exercise the missing-file effect before the new file reaches the tree.
      if (slowCreateListing) {
        slowCreateListing = false;
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      if (holdListing) {
        holdListing = false;
        await new Promise((resolve) => app.once('test:deliver-listing', resolve));
      }
      return listener(event, ...args);
    });
    return handle(channel, listener);
  };
  const rename = fs.rename;
  fs.rename = async (from, to) => {
    if (to === join(profile, '..', 'Alpha', 'Slow rename.page')) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (to === join(profile, '..', 'Alpha', 'Failure.md') && existsSync(join(profile, 'deny-save'))) {
      throw Object.assign(new Error('Simulated full disk'), { code: 'ENOSPC' });
    }
    return rename(from, to);
  };
}
require('../../dist-electron/main.cjs');
