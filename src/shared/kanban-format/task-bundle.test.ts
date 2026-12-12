import { describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../config';
import { taskBundle } from './task-bundle';

const source = 'meeting/notes.page' as WsPath;
const board = 'projects/plan.kanban' as WsPath;
const input = {
  source, excerpt: 'Café 🌿 \r\n\r\n[[Unfollowed]]  \n', unsaved: true,
  task: { board, lane: 'Review', title: 'Review plan', checked: false, raw: '../meeting/notes.page#node=internal-id', line: 123 },
};

describe('task preview', () => {
  it('uses only the captured task and source excerpt and reports exact UTF-8 bytes', () => {
    const bundle = taskBundle(input, []);
    expect(taskBundle(input, [])).toEqual(bundle);
    expect(bundle.text).toContain('- [ ] Review plan');
    expect(bundle.text).toContain('Review');
    expect(bundle.text).toContain(board);
    expect(bundle.text).toContain(source);
    expect(bundle.text).toContain('(unsaved)');
    expect(bundle.text.endsWith(input.excerpt)).toBe(true);
    expect(bundle.text).not.toContain('internal-id');
    expect(bundle.bytes).toBe(new TextEncoder().encode(bundle.text).byteLength);
    expect(bundle.estimatedTokens).toBe(Math.ceil(bundle.text.length / 4));
    expect(bundle.files.map((f) => f.path)).toEqual([board, source]);
    expect(bundle.files[1]).toMatchObject({ cut: true, unsaved: true, bytes: new TextEncoder().encode(input.excerpt).byteLength });
    expect(bundle.overBudget).toBe(false);
  });

  it('removes excluded content and paths, including the reference on the task', () => {
    const card = taskBundle({ ...input, task: { ...input.task, checked: true } }, [source]);
    expect(card.text).toContain('- [x] Review plan');
    expect(card.text).not.toContain(source);
    expect(card.text).not.toContain('Café');
    expect(card.text).not.toContain('unsaved');
    expect(card.files.map((f) => f.path)).toEqual([board]);
    const note = taskBundle(input, [board]);
    expect(note.text).not.toContain(board);
    expect(note.text).not.toContain('Review');
    expect(note.text).toContain(input.excerpt);
    expect(note.files.map((f) => f.path)).toEqual([source]);
    expect(taskBundle(input, [source, board])).toMatchObject({ text: '', files: [], bytes: 0, estimatedTokens: 0 });
  });

  it('never fetches missing excerpt text and warns when the capture alone is oversized', () => {
    expect(taskBundle({ ...input, excerpt: '' }, []).files.map((f) => f.path)).toEqual([board]);
    const large = '界'.repeat(Math.ceil(behavior('bundleMaxBytes') / 3));
    expect(taskBundle({ ...input, excerpt: large }, [board])).toMatchObject({ overBudget: true });
  });
});
