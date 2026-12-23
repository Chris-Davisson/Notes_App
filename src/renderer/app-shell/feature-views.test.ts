import { expect, it } from 'vitest';
import { CREATIONS, INTERFACE_PARTS, offersCommand, type FeatureSettings } from '../../contracts/features';
import { allowedViewsFor } from '../view-renderers/rules';
import { visibleFileViews } from './feature-views';

const hidden: FeatureSettings = { interfacePreset: 'custom', ...Object.fromEntries(INTERFACE_PARTS.map(part => [part, false])) };

it('keeps active, saved, declared and primary views available with every control hidden', () => {
  const allowed = allowedViewsFor('Note.md');
  expect(visibleFileViews(hidden, allowed, 'Note.md', '', 'markdown')).toEqual(['markdown', 'print']);
  expect(visibleFileViews(hidden, allowed, 'Note.md', '---\nlayout: docs\n---\n', 'code', 'article', 'reader')).toEqual(allowed);
  for (const [path, current] of [['a.ts', 'code'], ['a.page', 'page'], ['a.canvas', 'board'], ['a.kanban', 'kanban'], ['a.html', 'web']] as const) {
    expect(visibleFileViews(hidden, allowedViewsFor(path), path, '', current)).toContain(current);
  }
  expect(visibleFileViews(hidden, allowedViewsFor('a.html'), 'a.html', '', 'web')).toContain('code');
  const board = '---\nkanban-plugin: board\n---\n';
  expect(visibleFileViews(hidden, allowedViewsFor('x.md', board), 'x.md', board, 'markdown')).toContain('kanban');
});

it('filters creation and dynamic commands without disabling basic writing or recovery', () => {
  const choices = (s: FeatureSettings) => CREATIONS.filter(c => offersCommand(s, c.id)).map(c => c.kind);
  expect(choices(hidden)).toEqual(['md']);
  expect(choices({ interfacePreset: 'calm' })).toEqual(['md', 'page', 'canvas']);
  expect(choices({ interfacePreset: 'standard' })).toEqual(['md', 'page', 'canvas', 'article', 'kanban']);
  expect(choices({ interfacePreset: 'power' })).toHaveLength(CREATIONS.length);
  for (const id of ['llm:summary', 'openLlmSettings', 'copyContextBundle', 'newTerminal', 'makeTask', 'markdown.addProperty']) {
    expect(offersCommand(hidden, id)).toBe(false);
  }
  expect(offersCommand(hidden, 'showHistory')).toBe(true);
});
