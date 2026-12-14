import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import './file-tree.css';

export interface MenuItem {
  label: string;
  hint?: string | undefined;
  danger?: boolean;
  run(): void;
}

interface Props {
  x: number;
  y: number;
  items: MenuItem[];
  create: MenuItem[];
  close(): void;
  testId?: string;
}

function place(menu: HTMLElement, x: number, y: number, fallback: number) {
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = Math.max(0, x + width > innerWidth ? fallback - width : x) + 'px';
  menu.style.top = Math.max(0, Math.min(y, innerHeight - height)) + 'px';
}

export function TreeMenu({ x, y, items, create, close, testId }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const sub = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    place(root.current!, x, y, x);
    (trigger.current ?? root.current?.querySelector('button'))?.focus({ preventScroll: true });
    setExpanded(false);
  }, [x, y]);
  useLayoutEffect(() => {
    if (!expanded) return;
    const rect = root.current!.getBoundingClientRect();
    place(sub.current!, rect.right - 1, rect.top, rect.left + 1);
  }, [expanded]);
  useEffect(() => {
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [close]);

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') close();
    if (e.key === 'ArrowLeft') {
      setExpanded(false);
      trigger.current?.focus();
    }
    if (e.key === 'ArrowRight' && e.target === trigger.current) trigger.current.click();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const buttons = Array.from(e.currentTarget.querySelectorAll('button'));
      const i = buttons.indexOf(e.target as HTMLButtonElement);
      buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  };
  const buttons = (list: MenuItem[]) => list.map((item) => (
    <button type="button" key={item.label} role="menuitem" className={item.danger ? 'is-danger' : undefined}
      onPointerEnter={() => { if (list === items) setExpanded(false); }}
      onClick={() => { close(); item.run(); }}>
      {item.label}{item.hint && <span className="file-tree__menu-hint">{item.hint}</span>}
    </button>
  ));
  return createPortal(
    <div onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <div ref={root} role="menu" className="file-tree__menu" data-testid={testId} onKeyDown={keys}>
        {create.length > 0 && <button ref={trigger} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={expanded}
          onPointerEnter={() => setExpanded(true)} onClick={() => {
            setExpanded(true);
            requestAnimationFrame(() => sub.current?.querySelector('button')?.focus());
          }}>
          New <span aria-hidden="true">›</span>
        </button>}
        {buttons(items)}
      </div>
      {expanded && <div ref={sub} role="menu" aria-label="New" className="file-tree__menu" onKeyDown={keys}>{buttons(create)}</div>}
    </div>, document.body,
  );
}
