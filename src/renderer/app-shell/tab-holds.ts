import { useCallback, useEffect, useRef, useState } from 'react';
import type { BufferStore } from '../../contracts/buffer-store';
import type { Layout, Tab } from '../../contracts/pane-layout';
import type { WsPath } from '../../contracts/paths';
import { panesOf } from '../pane-layout/model';
import { needsBuffer } from '../view-renderers/rules';

interface Hold {
  path: WsPath;
  ready: boolean;
}

/**
 * Buffer lifetime for tabs (Phase 3 decision 2): a text tab holds its file's
 * buffer from the first time it is shown until it closes or points elsewhere,
 * so switching tabs never drops unsaved text or a conflict. Tabs restored but
 * never shown hold nothing (decision 4). Returns whether a tab's hold has
 * landed, so its view can mount.
 */
export function useTabHolds(buffers: BufferStore, layout: Layout | null): (tab: Tab) => boolean {
  const holds = useRef(new Map<string, Hold>());
  const [, bump] = useState(0);

  useEffect(() => {
    if (!layout) return;
    const want = new Map<string, WsPath>();
    for (const pane of panesOf(layout.root)) {
      for (const tab of pane.tabs) {
        if (tab.content.type !== 'file' || !needsBuffer(tab.content.path, tab.content.view)) continue;
        const held = holds.current.get(tab.id);
        if ((held && held.path === tab.content.path) || tab.id === pane.active) want.set(tab.id, tab.content.path);
      }
    }
    for (const [id, held] of holds.current) {
      if (want.get(id) === held.path) continue;
      holds.current.delete(id);
      void buffers.release(held.path);
    }
    for (const [id, path] of want) {
      if (holds.current.has(id)) continue;
      const hold: Hold = { path, ready: false };
      holds.current.set(id, hold);
      const landed = () => {
        hold.ready = true;
        bump((n) => n + 1);
      };
      buffers.hold(path).then(landed, landed);
    }
  }, [buffers, layout]);

  // The workspace closing releases everything it held.
  useEffect(
    () => () => {
      for (const held of holds.current.values()) void buffers.release(held.path);
      holds.current.clear();
    },
    [buffers],
  );

  return useCallback((tab: Tab) => holds.current.get(tab.id)?.ready === true, []);
}
