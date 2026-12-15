import { expect, it, vi } from 'vitest';
import { toWsPath } from '../../shared/workspace-path';
import { appendToNote, findNotes } from './note-actions';

const path = toWsPath('Home/Groceries.md');
function setup(text = 'Bread\r\n') {
  const content = { path, text, bom: true, eol: 'crlf', mtimeMs: 10, contentHash: 'original' };
  const invoke = vi.fn().mockResolvedValueOnce({ ok: true, content }).mockResolvedValue({ ok: true });
  const buffers = { hasUnsaved: vi.fn(() => false), refresh: vi.fn(async () => {}) };
  const append = (addition = 'Milk') => appendToNote({ invoke }, buffers, 'session', path, addition);
  return { append, buffers, invoke };
}

it('keeps duplicate note titles distinct and excludes non-Markdown files', () => {
  const files = [path, ...['Groceries.mdx', 'Groceries.page', 'Groceries.kanban', 'Groceries.markdown'].map(toWsPath)];
  expect(findNotes(files, ' GROCERIES ')).toEqual(['Groceries.markdown', 'Groceries.mdx', path]);
  expect(findNotes(files, 'Home/')).toEqual([path]);
});

it('preserves BOM and CRLF and checks the original file version in the same workspace', async () => {
  const { append, buffers, invoke } = setup();
  await append('Milk\nEggs');
  expect(invoke).toHaveBeenNthCalledWith(1, 'fs:readText', path, 'session');
  expect(invoke).toHaveBeenNthCalledWith(2, 'fs:writeText', {
    path, text: 'Bread\r\nMilk\r\nEggs', bom: true, expectedHash: 'original', expectedMtimeMs: 10, source: 'rewrite',
  }, 'session');
  expect(buffers.refresh).toHaveBeenCalledWith(path);
});

it('refuses drafts both before and during the read', async () => {
  const { append, buffers, invoke } = setup();
  buffers.hasUnsaved.mockReturnValueOnce(true);
  await expect(append()).rejects.toThrow(/pending edits/);
  expect(invoke).not.toHaveBeenCalled();
  buffers.hasUnsaved.mockReturnValueOnce(false).mockReturnValueOnce(true);
  await expect(append()).rejects.toThrow(/pending edits/);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('never writes to a Markdown Kanban board', async () => {
  const { append, invoke } = setup('---\nkanban-plugin: board\n---\n## Tasks');
  await expect(append()).rejects.toThrow(/Kanban/);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('reports a disk conflict without retrying', async () => {
  const { append, invoke, buffers } = setup();
  invoke.mockResolvedValueOnce({ ok: false, reason: 'conflict' });
  await expect(append()).rejects.toThrow(/changed/);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(buffers.refresh).not.toHaveBeenCalled();
});

it('treats a failed refresh after a successful write as committed', async () => {
  const { append, buffers, invoke } = setup('');
  buffers.refresh.mockRejectedValueOnce(new Error('offline'));
  await expect(append()).resolves.toBe(false);
  expect(invoke.mock.calls[1]?.[1].text).toBe('Milk');
});
