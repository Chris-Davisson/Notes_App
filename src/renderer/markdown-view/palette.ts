import type { EditorView } from '@codemirror/view';
import type { Command } from '../../contracts/command-palette';
import type { ViewServices } from '../../contracts/view-renderers';
import { toggleChecked } from './commands';
import { focusedSurface } from './surface';
import { addColumn, addRow, deleteColumn, deleteRow, inTable, insertTable } from './tables';
import { addPropertyCommand } from './properties-widget';
import { tidyAllTables } from './table-tidy';

/**
 * Block: markdown-view. Palette commands for the Markdown editor that last
 * had focus (Phase 8 decision 9): the rich editor's table and checklist
 * commands, as text edits. Registered while any Markdown editor is mounted.
 */
type ViewCommand = (target: EditorView) => boolean;

const entry = (id: string, title: string, command: ViewCommand, needsTable: boolean): Command => ({
  id,
  title,
  enabled: () => {
    const s = focusedSurface();
    return !!s && !s.view.state.readOnly && (!needsTable || inTable(s.view.state));
  },
  run: () => {
    const s = focusedSurface();
    if (!s) return;
    s.run(command);
    s.focus();
  },
});

const COMMANDS: readonly Command[] = [
  entry('markdown.insertTable', 'Table: Insert Table', insertTable, false),
  entry('markdown.rowBelow', 'Table: Insert Row Below', addRow(true), true),
  entry('markdown.rowAbove', 'Table: Insert Row Above', addRow(false), true),
  entry('markdown.columnRight', 'Table: Insert Column Right', addColumn(true), true),
  entry('markdown.columnLeft', 'Table: Insert Column Left', addColumn(false), true),
  entry('markdown.deleteRow', 'Table: Delete Row', deleteRow, true),
  entry('markdown.deleteColumn', 'Table: Delete Column', deleteColumn, true),
  entry('markdown.tidyTables', 'Table: Line Up All Tables in Note', tidyAllTables, false),
  entry('markdown.addProperty', 'Properties: Add Property', addPropertyCommand, false),
  entry('markdown.toggleChecked', 'Checklist: Toggle Item', toggleChecked, false),
];

let mounted = 0;
let unregister: (() => void) | null = null;

/** Call on mount; the returned function on unmount. */
export function holdMarkdownCommands(services: ViewServices): () => void {
  if (mounted++ === 0) unregister = services.registerCommands(COMMANDS);
  return () => {
    if (--mounted === 0) {
      unregister?.();
      unregister = null;
    }
  };
}
