import { expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { resolveLinkTarget } from '../../shared/references/resolve';
import { cycleEmbed, cycleInterval, svgFrames } from './svg-frames';

it('cycles numeric siblings in order starting at the chosen SVG and excludes unrelated files', () => {
  const files = () => ['a/f-10.svg', 'a/f-1.svg', 'a/f-2.svg', 'b/f-3.svg', 'a/f-2.png', 'a/f-2-3.svg', 'a/f-1.svg.bak'] as WsPath[];
  expect(svgFrames('a/f-2.svg' as WsPath, files)).toEqual(['a/f-2.svg', 'a/f-10.svg', 'a/f-1.svg']);
  expect(svgFrames('a/icon.svg' as WsPath, files)).toEqual(['a/icon.svg']);
  expect(svgFrames('a/f-9.svg' as WsPath, files)).toEqual(['a/f-9.svg']);
});

it('keeps playback opt-in, with a bounded frame duration', () => {
  expect(cycleInterval('a.svg?cycle')).toBe(500);
  expect(cycleInterval('a.svg?cycle=780')).toBe(780);
  for (const url of ['a.svg', 'a.svg#cycle', 'a.svg?cycle=2', 'a.svg?cycle=60001', 'a.svg?cycle=invalid']) {
    expect(cycleInterval(url)).toBeNull();
  }
});

it('copies a workspace-root image link that resolves from a nested article', () => {
  const path = 'My art/Fig (1) #2-01.svg' as WsPath;
  const link = cycleEmbed(path, 250);
  const target = link.slice(link.indexOf('](') + 2, -1);
  expect(resolveLinkTarget('notes/example.md' as WsPath, target)).toBe(path);
  expect(cycleInterval(target)).toBe(250);
});
