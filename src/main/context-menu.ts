import { BrowserWindow, Menu, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from 'electron';
import type { FormatAction } from '../contracts/app';
import type { LlmTask } from '../contracts/llm';

export interface ContextMenuHandlers {
  replaceMisspelling(word: string): void;
  addWordToDictionary(word: string): void;
  format(action: FormatAction): void;
  llmTasks?: readonly LlmTask[];
  runLlmTask?: (taskId: string) => void;
}

/**
 * Pure builder for the native Electron text & spellcheck right-click menu.
 * Returns null when the click is outside editable text and has no selection or
 * misspelled word, leaving custom renderer context menus (sidebar, tree, page,
 * whiteboard) untouched.
 */
export function buildContextMenuTemplate(
  params: Pick<ContextMenuParams, 'isEditable' | 'misspelledWord' | 'dictionarySuggestions' | 'selectionText' | 'editFlags'>,
  handlers: ContextMenuHandlers,
): MenuItemConstructorOptions[] | null {
  const hasMisspelling = Boolean(params.misspelledWord);
  const hasSelection = params.selectionText.trim().length > 0;
  if (!params.isEditable && !hasMisspelling && !hasSelection) return null;

  const items: MenuItemConstructorOptions[] = [];

  if (hasMisspelling) {
    if (params.dictionarySuggestions.length > 0) {
      for (const word of params.dictionarySuggestions) {
        items.push({ label: word, click: () => handlers.replaceMisspelling(word) });
      }
    } else {
      items.push({ label: 'No spelling suggestions', enabled: false });
    }
    items.push({ label: `Add "${params.misspelledWord}" to Dictionary`, click: () => handlers.addWordToDictionary(params.misspelledWord) });
    items.push({ type: 'separator' });
  }

  if (params.isEditable) {
    items.push(
      { role: 'undo', enabled: params.editFlags.canUndo },
      { role: 'redo', enabled: params.editFlags.canRedo },
      { type: 'separator' },
      { role: 'cut', enabled: params.editFlags.canCut },
      { role: 'copy', enabled: params.editFlags.canCopy },
      { role: 'paste', enabled: params.editFlags.canPaste },
      { role: 'pasteAndMatchStyle', label: 'Paste as Plain Text', enabled: params.editFlags.canPaste },
      { role: 'delete', enabled: params.editFlags.canDelete },
      { type: 'separator' },
      { role: 'selectAll', enabled: params.editFlags.canSelectAll },
      { type: 'separator' },
      {
        label: 'Format',
        submenu: [
          { label: 'Bold', click: () => handlers.format('bold') },
          { label: 'Italic', click: () => handlers.format('italic') },
          { label: 'Strikethrough', click: () => handlers.format('strike') },
          { label: 'Inline Code', click: () => handlers.format('code') },
          { type: 'separator' },
          { label: 'Heading 1', click: () => handlers.format('h1') },
          { label: 'Heading 2', click: () => handlers.format('h2') },
          { label: 'Heading 3', click: () => handlers.format('h3') },
          { label: 'Normal Text', click: () => handlers.format('paragraph') },
          { type: 'separator' },
          { label: 'Bullet List', click: () => handlers.format('bullet') },
          { label: 'Numbered List', click: () => handlers.format('ordered') },
          { label: 'Checklist', click: () => handlers.format('check') },
          { label: 'Quote', click: () => handlers.format('quote') },
        ],
      },
    );
    const llmTasks = handlers.llmTasks ?? [];
    if (llmTasks.length > 0 && handlers.runLlmTask) {
      const runTask = handlers.runLlmTask;
      items.push(
        { type: 'separator' },
        {
          label: 'AI Tasks',
          submenu: llmTasks.map((task) => ({
            label: task.name,
            enabled: task.kind !== 'replace-selection' || hasSelection,
            click: () => runTask(task.id),
          })),
        },
      );
    }
  } else if (hasSelection) {
    items.push({ role: 'copy', enabled: params.editFlags.canCopy });
  }

  return items.length > 0 ? items : null;
}

/** Installs native spellcheck, text editing, formatting, and AI task right-click menus on the main window. */
export function installContextMenu(
  contents: WebContents,
  onFormat: (action: FormatAction) => void,
  getLlmTasks?: () => readonly LlmTask[],
  onLlmTask?: (taskId: string) => void,
): void {
  contents.on('context-menu', (_event, params) => {
    const template = buildContextMenuTemplate(params, {
      replaceMisspelling: (word) => contents.replaceMisspelling(word),
      addWordToDictionary: (word) => contents.session.addWordToSpellCheckerDictionary(word),
      format: onFormat,
      // AI tasks edit the active note: offer them only in the app's own editors,
      // never in form fields (rename, search) or inside a Live Web page's frame.
      llmTasks: params.frame?.parent === null && params.formControlType === 'none' ? getLlmTasks?.() : undefined,
      runLlmTask: onLlmTask,
    });
    if (!template) return;
    const win = BrowserWindow.fromWebContents(contents) ?? undefined;
    Menu.buildFromTemplate(template).popup({ window: win });
  });
}
