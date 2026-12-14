import { expect, it, vi } from 'vitest';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { updateImageDrafts } from './image-drafts';

it('updates a newly dropped image in a manual-save draft without saving or touching conflicts', () => {
  const edit = vi.fn();
  const buffers = {
    unsavedPaths: () => ['notes/test.md', 'notes/conflict.md'],
    get: (path: string) => ({ state: path.endsWith('test.md') ? 'dirty' : 'conflict', text: 'draft ![x](A%20B.png)' }),
    edit,
  };
  updateImageDrafts(buffers as unknown as BufferStore, 'notes/a b.png' as WsPath, 'art/a b.png' as WsPath, true);
  expect(edit).toHaveBeenCalledExactlyOnceWith('notes/test.md', 'draft ![x](../art/a%20b.png)', 'user');
});
