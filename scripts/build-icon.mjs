// Run with Electron to use the same SVG renderer as the workspace header.
import { app, BrowserWindow } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await win.loadURL('about:blank');
  const folder = join(import.meta.dirname, '..', 'public');
  const svg = readFileSync(join(folder, 'icon.svg')).toString('base64');
  const png = await win.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,${svg}';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    canvas.getContext('2d').drawImage(image, 0, 0, 1024, 1024);
    return canvas.toDataURL().split(',')[1];
  })()`);
  writeFileSync(join(folder, 'icon.png'), Buffer.from(png, 'base64'));
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
