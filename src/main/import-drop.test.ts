import { describe, expect, it, vi } from 'vitest';
import { WORKSPACE_ROOT } from '../shared/workspace-path';
import { droppedImage, importDrop } from './import-drop';

describe('browser image drops', () => {
  it('uses the image bytes to determine the file extension and avoids unsafe names', () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    expect(droppedImage('sample.jpg', png).name).toBe('sample.png');
    expect(droppedImage('../sample.jpg', png).name).toBe('image.png');
    expect(droppedImage('con.png', png).name).toBe('image.png');
    expect(() => droppedImage('fake.svg', Buffer.from('<html>login</html>'))).toThrow(/supported image/);
  });

  it.each(['file:///etc/test.png', 'http://127.0.0.1/a.jpg', 'http://[::1]/a.jpg', 'http://169.254.0.1/test.svg'])(
    'rejects non-public image address %s before writing', async (url) => {
      const writer = { importFile: vi.fn() };
      await expect(importDrop(WORKSPACE_ROOT, { kind: 'url', url }, '/', false, writer, vi.fn())).rejects.toThrow();
      expect(writer.importFile).not.toHaveBeenCalled();
    });
});
