import type { Command } from '../../contracts/command-palette';
import type { ViewServices } from '../../contracts/view-renderers';
import { toggleChecked } from './commands';
import { focusedSurface } from './surface';
import { addColumn, addRow, deleteColumn, deleteRow, insertTable } from './tables';
import type { Command as PmCommand } from 'prosemirror-state';

/**
 * Block: rich-editor. Palette commands for the rich editor that last had
 * focus (Phase 4 decision 9: table rows and columns; plus checklist toggle).
 * Registered while any rich editor is mounted.
 */
const entry = (id: string, title: string, command: PmCommand): Command => ({
  id,
  title,
  enabled: () => focusedSurface()?.can(command) ?? false,
  run: () => void focusedSurface()?.run(command),
});

const COMMANDS: readonly Command[] = [
  entry('rich.insertTable', 'Table: Insert Table', insertTable),
  entry('rich.rowBelow', 'Table: Insert Row Below', addRow(true)),
  entry('rich.rowAbove', 'Table: Insert Row Above', addRow(false)),
  entry('rich.columnRight', 'Table: Insert Column Right', addColumn(true)),
  entry('rich.columnLeft', 'Table: Insert Column Left', addColumn(false)),
  entry('rich.deleteRow', 'Table: Delete Row', deleteRow),
  entry('rich.deleteColumn', 'Table: Delete Column', deleteColumn),
  entry('rich.toggleChecked', 'Checklist: Toggle Item', toggleChecked),
];

let mounted = 0;
let unregister: (() => void) | null = null;

/** Call on mount; the returned function on unmount. */
export function holdRichCommands(services: ViewServices): () => void {
  if (mounted++ === 0) unregister = services.registerCommands(COMMANDS);
  return () => {
    if (--mounted === 0) {
      unregister?.();
      unregister = null;
    }
  };
}
