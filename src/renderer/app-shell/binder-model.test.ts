import { describe, expect, it } from 'vitest';
import type { FileStat, WsPath } from '../../contracts/paths';
import { buildBinderSections, buildSectionContents, displayPageTitle, isNotebookPageFile, sectionOfPath } from './binder-model';

const dir = (path: string): FileStat => ({ path: path as WsPath, kind: 'dir', size: 0, mtimeMs: 1 });
const file = (path: string): FileStat => ({ path: path as WsPath, kind: 'file', size: 10, mtimeMs: 1 });

describe('binder-model', () => {
  it('maps top-level folders to sections and includes Quick Notes for root files', () => {
    const entries: FileStat[] = [
      file('Inbox.page'),
      file('pic.png'),
      dir('Classes'),
      dir('Classes/CS101'),
      file('Classes/Syllabus.md'),
      file('Classes/CS101/Week 1.page'),
      file('Classes/CS101/slides.pdf'),
      dir('Empty Section'),
    ];

    const sections = buildBinderSections(entries);
    expect(sections.map((s) => [s.id, s.name, s.pageCount])).toEqual([
      ['', 'Quick Notes', 1],
      ['Classes', 'Classes', 2],
      ['Empty Section', 'Empty Section', 0],
    ]);
    for (const s of sections) {
      expect(s.accent).toBeGreaterThanOrEqual(1);
      expect(s.accent).toBeLessThanOrEqual(6);
    }
  });

  it('groups section pages cleanly and toggles non-note assets separately', () => {
    const entries: FileStat[] = [
      dir('Classes'),
      dir('Classes/CS101'),
      file('Classes/Overview.page'),
      file('Classes/CS101/Lecture 1.page'),
      file('Classes/CS101/reading.md'),
      file('Classes/CS101/diagram.png'),
    ];

    const calm = buildSectionContents(entries, 'Classes' as WsPath, false);
    expect(calm.assetCount).toBe(1);
    expect(calm.groups.map((g) => [g.label, g.items.map((i) => [i.title, i.badge])])).toEqual([
      ['', [['Overview', null]]],
      [
        'CS101',
        [
          ['Lecture 1', null],
          ['reading', 'md'],
        ],
      ],
    ]);

    const withAssets = buildSectionContents(entries, 'Classes' as WsPath, true);
    expect(withAssets.groups[1]?.items.map((i) => [i.title, i.badge, i.isNote])).toEqual([
      ['Lecture 1', null, true],
      ['reading', 'md', true],
      ['diagram.png', 'img', false],
    ]);
  });

  it('resolves section paths, clean titles, and notebook file detection', () => {
    expect(sectionOfPath('Classes/CS101/Week 1.page' as WsPath)).toBe('Classes');
    expect(sectionOfPath('Scratch.page' as WsPath)).toBe('');
    expect(sectionOfPath(null)).toBe('');

    expect(displayPageTitle('Classes/Week 1.page' as WsPath)).toBe('Week 1');
    expect(displayPageTitle('Notes/Ideas.md' as WsPath)).toBe('Ideas');
    expect(displayPageTitle('Projects/Sprint.kanban' as WsPath)).toBe('Sprint');
    expect(displayPageTitle('Board/Map.canvas' as WsPath)).toBe('Map.canvas');

    expect(isNotebookPageFile('a.page')).toBe(true);
    expect(isNotebookPageFile('a.md')).toBe(true);
    expect(isNotebookPageFile('a.canvas')).toBe(true);
    expect(isNotebookPageFile('a.kanban')).toBe(true);
    expect(isNotebookPageFile('a.pdf')).toBe(false);
    expect(isNotebookPageFile('a.mp4')).toBe(false);
  });
});
