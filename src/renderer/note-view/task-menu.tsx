import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type ArticlePartTarget, type LlmConfig, type LlmTask, tasksWithModel } from '../../contracts/llm';
import type { WsPath } from '../../contracts/paths';
import type { ViewServices } from '../../contracts/view-renderers';
import { normalizeVisibleText } from '../../shared/llm/insert';
import { headingDepth, type Note } from '../../shared/note-html/note';
import { text } from '../../shared/note-html/tree';
import { api } from '../ipc';

/** The part of the file a right-click landed on, so a result goes to the exact section, paragraph, lead or info box. */
export function partAt(el: Element, note: Note, source: string): { target: ArticlePartTarget; label: string; snippet: string } {
  const { blocks, split, head } = note;
  const written = (from: number, to: number) => blocks.slice(from, to).map(({ node }) => source.slice(node.at?.start, node.at?.end)).join('\n\n');
  const lead = [head.summary, written(0, split)].filter(Boolean).join('\n\n') || source.slice(0, 2400);
  if (el.closest('.note-page > header, .note-facts')) return { target: { kind: 'infobox' }, label: 'Article infobox', snippet: lead };
  const holder = el.closest<HTMLElement>('[data-block]');
  if (!holder) return { target: { kind: 'lead' }, label: 'Article', snippet: lead };

  const index = Number(holder.dataset.block);
  const passage = (el.closest('p, li, blockquote, pre, tr') ?? holder).textContent?.trim();
  const blockText = passage ? { blockText: passage } : {};
  const isHeading = (i: number) => headingDepth(blocks[i]!.node) > 0;
  let at = index;
  while (at >= 0 && !isHeading(at)) at--;
  if (at < 0) return { target: { kind: 'lead', ...blockText }, label: 'Article lead', snippet: lead };

  const heading = text(blocks[at]!.node).trim();
  const wanted = normalizeVisibleText(heading);
  let next = at + 1;
  while (next < blocks.length && !isHeading(next)) next++;
  return {
    target: {
      kind: 'section', sectionHeading: heading, clickedHeading: at === index, ...(at === index ? {} : blockText),
      headingOccurrence: blocks.slice(0, at).filter((b, i) => isHeading(i) && normalizeVisibleText(text(b.node)) === wanted).length,
    },
    label: heading ? `Section "${heading}"` : 'Section',
    snippet: blocks.slice(at, next).map(b => text(b.node).trim()).filter(Boolean).join('\n\n') || source.slice(0, 2400),
  };
}

/** Selection tasks need a selection. */
const offered = (task: LlmTask, selection: string) => task.kind !== 'replace-selection' || Boolean(selection);

interface Menu extends ReturnType<typeof partAt> { x: number; y: number; selection: string }

/** Local AI tasks on the part under the pointer. Without one that applies, the native menu opens. */
export function useTaskMenu({ enabled, services, path, note, source, edit }: { enabled: boolean; services: ViewServices; path: WsPath; note: Note; source: string; edit: (() => void) | undefined }) {
  const [config, setConfig] = useState<LlmConfig | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void api.invoke('llm:getConfig').then(cfg => live && setConfig(cfg)).catch(() => {});
    const off = api.on('llm:changed', cfg => live && setConfig(cfg));
    return () => {
      live = false;
      off();
    };
  }, [enabled]);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setMenu(null);
    };
    const events = ['pointerdown', 'keydown', 'scroll'];
    events.forEach(name => window.addEventListener(name, dismiss, true));
    return () => events.forEach(name => window.removeEventListener(name, dismiss, true));
  }, [menu]);
  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!menu || !el) return;
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(0, Math.min(menu.x, window.innerWidth - width))}px`;
    el.style.top = `${Math.max(0, Math.min(menu.y, window.innerHeight - height))}px`;
  }, [menu]);

  const tasks = tasksWithModel(config);
  const icon = tasks.find(task => task.kind === 'svg-icon');
  const run = (task: LlmTask, target = menu!.target, targetLabel = menu!.label) => {
    services.runLlmTask?.({
      path, taskId: task.id, target, targetLabel,
      context: {
        title: note.title, part: target.kind,
        ...(target.sectionHeading ? { section: target.sectionHeading } : {}),
        text: task.kind === 'frontmatter' ? source.slice(0, 6000) : menu!.snippet,
        ...(menu!.selection ? { selection: menu!.selection } : {}),
      },
    });
  };
  const item = (label: string, act: () => void, testId?: string, disabled = false) => (
    <button key={label} type="button" role="menuitem" className="note-menu-item" data-testid={testId} disabled={disabled}
      onClick={() => { act(); setMenu(null); }}>{label}</button>
  );
  const open = (e: MouseEvent) => {
    const selection = window.getSelection()?.toString().trim() ?? '';
    if (!enabled || !services.runLlmTask || !tasks.some(task => offered(task, selection))) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, selection, ...partAt(e.target as Element, note, source) });
  };
  return {
    open,
    menu: menu && createPortal(
      <div ref={box} className="note-menu" role="menu" data-testid="article-context-menu" style={{ left: menu.x, top: menu.y }}>
        <div className="note-menu-header">
          <span className="note-menu-target">{menu.label}</span>
          <span className="note-menu-model">{config?.model || 'Per-task models'}</span>
        </div>
        {menu.selection && <>
          {item('Copy selection', () => void api.invoke('bundle:copy', menu.selection))}
          <div className="note-menu-sep" />
        </>}
        {tasks.filter(task => offered(task, menu.selection)).map(task => {
          const place = /^svg-(icon|cycle)$/.test(task.kind) ? (menu.target.kind === 'infobox' ? ' → Infobox' : ' here') : '';
          return item(task.name + place, () => run(task), `article-menu-task-${task.id}`);
        })}
        {icon && menu.target.kind !== 'infobox' && item(`${icon.name} → Infobox`, () => run(icon, { kind: 'infobox' }, 'Article infobox'), 'article-menu-infobox-icon')}
        <div className="note-menu-sep" />
        {item('Edit note', () => edit?.(), undefined, !edit)}
        {services.openLlmSettings && item('Configure Local LLM & Tasks…', services.openLlmSettings, 'article-menu-configure-llm')}
      </div>, document.body),
  };
}
