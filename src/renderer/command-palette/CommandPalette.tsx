import { useEffect, useMemo, useRef, useState } from 'react';
import type { CommandRegistry } from '../../contracts/command-palette';
import type { WsPath } from '../../contracts/paths';
import { fuzzyScore } from './registry';
import './command-palette.css';

/** Results shown at most; typing narrows them. */
const MAX_SHOWN = 50;

export type PaletteMode = 'commands' | 'files';

interface Item {
  key: string;
  label: string;
  hint?: string;
  run(): void;
}

/** The command and file palettes: type to filter, arrows to move, Enter to run, Esc to close. */
export function CommandPalette({ mode, registry, files, onOpenFile, onClose, visible }: { visible?(id: string): boolean; mode: PaletteMode; registry: CommandRegistry; files(): WsPath[]; onOpenFile(path: WsPath): void; onClose(): void }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), [mode]);
  // Commands that can run right now, as the palette opens.
  const [commands] = useState(() => registry.list().filter(c => !visible || visible(c.id)));
  const all = useMemo(() => (mode === 'files' ? files() : []), [mode, files]);

  const items = useMemo<Item[]>(() => {
    const source: Item[] =
      mode === 'commands'
        ? commands.map((c) => ({ key: c.id, label: c.title, hint: registry.bindingOf(c.id), run: () => registry.run(c.id) }))
        : all.map((p) => ({ key: p, label: p, run: () => onOpenFile(p) }));
    if (!query.trim()) return source.slice(0, MAX_SHOWN);
    return source
      .map((item) => ({ item, score: fuzzyScore(query, item.label) }))
      .filter((s): s is { item: Item; score: number } => s.score !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SHOWN)
      .map((s) => s.item);
  }, [mode, commands, all, query, registry, onOpenFile]);

  useEffect(() => setIndex(0), [query, mode]);
  const choose = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div className="palette__backdrop" onPointerDown={onClose}>
      <div className="palette" role="dialog" aria-label={mode === 'files' ? 'Open file' : 'Commands'} data-testid={`palette-${mode}`} onPointerDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="palette__input"
          placeholder={mode === 'files' ? 'Open a file by name' : 'Run a command'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            else if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, items.length - 1));
            else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === 'Enter') choose(items[index]);
            else return;
            e.preventDefault();
          }}
        />
        <ul className="palette__list" role="listbox">
          {items.map((item, i) => (
            <li key={item.key} role="option" aria-selected={i === index} className={`palette__item${i === index ? ' is-selected' : ''}`} onPointerEnter={() => setIndex(i)} onClick={() => choose(item)}>
              <span className="palette__label">{item.label}</span>
              {item.hint && <kbd className="palette__hint">{item.hint}</kbd>}
            </li>
          ))}
          {items.length === 0 && <li className="palette__empty">No matches</li>}
        </ul>
      </div>
    </div>
  );
}
