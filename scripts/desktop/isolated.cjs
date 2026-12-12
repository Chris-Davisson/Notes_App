/* eslint-disable @typescript-eslint/no-require-imports */
const { app } = require('electron');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const profile = process.env.NOTES_TEST_PROFILE;
if (!profile) throw new Error('Use npm run test:desktop to create a temporary profile.');
app.setPath('userData', profile);
app.setPath('sessionData', profile);
// Fail only a named fixture's last rename, independently of History writes.
// The marker lives outside the watched folders. No production hooks required.
if (process.env.NOTES_TEST_FAILURES === '1') {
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
