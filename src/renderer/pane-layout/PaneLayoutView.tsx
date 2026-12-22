import { FileIcon, Icon } from '../styles/Icon';
import { useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { TREE_DRAG_TYPE } from '../../contracts/file-tree';
import type { Layout, LayoutCommand, LayoutNode, PaneNode, SplitEdge, SplitNode, Tab } from '../../contracts/pane-layout';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { dropEdge, findPane } from './model';
import './pane-layout.css';

/** Drag-and-drop data type a tab carries: its id. */
export const TAB_DRAG_TYPE = 'application/x-notes-tab';
/** How far into a pane, as a share of its size, a drop splits instead of moving the tab in. */
const EDGE_BAND = 0.25;

export interface PaneLayoutViewProps {
  layout: Layout;
  dispatch(command: LayoutCommand): void;
  tabTitle(tab: Tab): string;
  tabTooltip(tab: Tab): string;
  /** A marker after the title: unsaved or in conflict. */
  tabMarker(tab: Tab): 'dirty' | 'conflict' | null;
  /** The pane's header and its active tab's view. */
  renderPane(pane: PaneNode, active: boolean): ReactNode;
  /** A file dropped from the tree onto a pane: opened in it, or in a new pane at `edge`. */
  onDropPath(pane: string, path: WsPath, edge: SplitEdge | null): void;
  /** Opens a new blank tab in `pane` when the tab bar's + button is clicked. */
  onNewTab?(pane: string): void;
  /** Tooltip for the tab bar's + button (e.g. with its shortcut). */
  newTabTooltip?: string;
}

/**
 * Block: pane-layout (renderer). Recursive splits with draggable dividers, a
 * tab bar per pane, tabs dragged between panes or to a pane's edge to split,
 * and Zen mode (only the active pane). Content comes from `renderPane`.
 */
export function PaneLayoutView(props: PaneLayoutViewProps) {
  const { layout } = props;
  if (layout.zen) {
    const pane = findPane(layout, layout.activePane);
    return <div className="pane-layout is-zen">{pane && <Pane {...props} pane={pane} active />}</div>;
  }
  return (
    <div className="pane-layout">
      <Branch {...props} node={layout.root} />
    </div>
  );
}

function Branch(props: PaneLayoutViewProps & { node: LayoutNode }) {
  const { node } = props;
  return node.type === 'pane' ? <Pane {...props} pane={node} active={node.id === props.layout.activePane} /> : <Split {...props} split={node} />;
}

function Split(props: PaneLayoutViewProps & { split: SplitNode }) {
  const { split, dispatch } = props;
  const box = useRef<HTMLDivElement>(null);
  /** Sizes while a divider is dragged; the layout gets them when it is let go. */
  const [live, setLive] = useState<number[] | null>(null);
  const sizes = live ?? split.sizes;
  const row = split.direction === 'row';

  const startDrag = (e: ReactPointerEvent, i: number) => {
    const el = box.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const total = row ? el.clientWidth : el.clientHeight;
    const min = Math.min(behavior('minPaneSizePx') / Math.max(total, 1), (sizes[i]! + sizes[i + 1]!) / 2);
    const start = row ? e.clientX : e.clientY;
    const base = [...sizes];
    let latest = base;
    const move = (ev: PointerEvent) => {
      const delta = ((row ? ev.clientX : ev.clientY) - start) / Math.max(total, 1);
      const pair = base[i]! + base[i + 1]!;
      const a = Math.min(Math.max(base[i]! + delta, min), pair - min);
      latest = base.map((s, j) => (j === i ? a : j === i + 1 ? pair - a : s));
      setLive(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLive(null);
      dispatch({ type: 'resize', split: split.id, sizes: latest });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div ref={box} className={`pane-split pane-split--${split.direction}`}>
      {split.children.map((child, i) => (
        <div key={child.id} className="pane-split__cell" style={{ flexGrow: sizes[i] ?? 1 }}>
          <Branch {...props} node={child} />
          {i < split.children.length - 1 && <div className="pane-split__divider" role="separator" aria-orientation={row ? 'vertical' : 'horizontal'} onPointerDown={(e) => startDrag(e, i)} />}
        </div>
      ))}
    </div>
  );
}

const draggingTab = (e: DragEvent) => e.dataTransfer.types.includes(TAB_DRAG_TYPE);
const draggingPath = (e: DragEvent) => e.dataTransfer.types.includes(TREE_DRAG_TYPE);

function Pane(props: PaneLayoutViewProps & { pane: PaneNode; active: boolean }) {
  const { pane, active, dispatch } = props;
  const [drop, setDrop] = useState<SplitEdge | 'center' | null>(null);
  const body = useRef<HTMLDivElement>(null);

  // A view may take the drop itself and stop it (an image into a note, a file onto a Page or Canvas), and a drag
  // can end anywhere: clear the overlay on any drop or drag end, not only on the pane's own drop.
  useEffect(() => {
    if (!drop) return;
    const clear = () => setDrop(null);
    document.addEventListener('drop', clear, true);
    document.addEventListener('dragend', clear, true);
    return () => {
      document.removeEventListener('drop', clear, true);
      document.removeEventListener('dragend', clear, true);
    };
  }, [drop]);

  const edgeAt = (e: DragEvent): SplitEdge | null => {
    const r = body.current!.getBoundingClientRect();
    return dropEdge((e.clientX - r.left) / Math.max(r.width, 1), (e.clientY - r.top) / Math.max(r.height, 1), EDGE_BAND);
  };

  const onBodyDragOver = (e: DragEvent) => {
    if (!draggingTab(e) && !draggingPath(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = draggingTab(e) ? 'move' : 'copy';
    setDrop(edgeAt(e) ?? 'center');
  };
  const onBodyDrop = (e: DragEvent) => {
    setDrop(null);
    const edge = edgeAt(e);
    const tab = e.dataTransfer.getData(TAB_DRAG_TYPE);
    const path = e.dataTransfer.getData(TREE_DRAG_TYPE);
    if (!tab && !path) return;
    e.preventDefault();
    if (tab) dispatch(edge ? { type: 'split', pane: pane.id, edge, tab } : { type: 'move', tab, toPane: pane.id });
    else props.onDropPath(pane.id, path as WsPath, edge);
  };

  const tabStrip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const current = tabStrip.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pane.active]);

  const dropOnBar = (e: DragEvent, index?: number) => {
    const tab = e.dataTransfer.getData(TAB_DRAG_TYPE);
    if (!tab) return;
    e.preventDefault();
    e.stopPropagation();
    dispatch({ type: 'move', tab, toPane: pane.id, ...(index !== undefined ? { index } : {}) });
  };

  return (
    <section
      className={`pane${active ? ' is-active' : ''}`}
      data-pane-id={pane.id}
      onPointerDownCapture={() => !active && dispatch({ type: 'focus', pane: pane.id })}
      onFocusCapture={event => {
        // Keyboard navigation can enter a pane without a pointer event. Keep
        // commands such as Undo from reaching the editor in the previous pane.
        if (!active && event.currentTarget.contains(event.target)) dispatch({ type: 'focus', pane: pane.id });
      }}
    >
      <div className="pane__tabs" onDragOver={(e) => draggingTab(e) && e.preventDefault()} onDrop={(e) => dropOnBar(e)}>
        <div ref={tabStrip} className="pane__tab-list" role="tablist">
          {pane.tabs.map((tab, i) => {
            const marker = props.tabMarker(tab);
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={tab.id === pane.active}
                tabIndex={tab.id === pane.active ? 0 : -1}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  const index = e.key === 'ArrowLeft' ? (i + pane.tabs.length - 1) % pane.tabs.length
                    : e.key === 'ArrowRight' ? (i + 1) % pane.tabs.length
                    : e.key === 'Home' ? 0 : e.key === 'End' ? pane.tabs.length - 1 : -1;
                  if (index < 0) return;
                  e.preventDefault();
                  dispatch({ type: 'activate', pane: pane.id, tab: pane.tabs[index]!.id });
                  tabStrip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus();
                }}
                className={`pane__tab${tab.id === pane.active ? ' is-active' : ''}`}
                title={props.tabTooltip(tab)}
                draggable
                onDragStart={(e) => e.dataTransfer.setData(TAB_DRAG_TYPE, tab.id)}
                onDragOver={(e) => draggingTab(e) && e.preventDefault()}
                onDrop={(e) => dropOnBar(e, i)}
                onClick={() => dispatch({ type: 'activate', pane: pane.id, tab: tab.id })}
                onAuxClick={(e) => e.button === 1 && dispatch({ type: 'close', pane: pane.id, tab: tab.id })}
              >
                {tab.content.type === 'file' ? <FileIcon path={tab.content.path} /> :
                  <Icon name={tab.content.type === 'search' ? 'search' : tab.content.type === 'terminal' ? 'terminal' : tab.content.type === 'settings' ? 'settings' : tab.content.type === 'newTab' ? 'file' : 'history'} />}
                <span className="pane__tab-title">{props.tabTitle(tab)}</span>
                {marker && <span className={`pane__tab-marker is-${marker}`} aria-label={marker === 'dirty' ? 'Unsaved' : 'Not saved: conflict'} />}
                <button
                  type="button"
                  className="pane__tab-close"
                  aria-label="Close"
                  onClick={(e) => {
                    e.stopPropagation();
                    dispatch({ type: 'close', pane: pane.id, tab: tab.id });
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
            );
          })}
        </div>
        {props.onNewTab && (
          <div className="pane__tab-actions">
            <button
              type="button"
              className="pane__tab-add"
              data-testid="pane-new-tab"
              aria-label="New tab"
              title={props.newTabTooltip ?? 'New tab'}
              onClick={() => props.onNewTab!(pane.id)}
            >
              <Icon name="add" />
            </button>
          </div>
        )}
      </div>
      <div
        ref={body}
        className="pane__body"
        onDragOver={onBodyDragOver}
        onDragLeave={(e) => !body.current?.contains(e.relatedTarget as Node | null) && setDrop(null)}
        onDrop={onBodyDrop}
      >
        {props.renderPane(pane, active)}
        {drop && <div className={`pane__drop pane__drop--${drop}`} />}
      </div>
    </section>
  );
}
