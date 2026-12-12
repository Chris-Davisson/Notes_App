import { describe, expect, it, vi } from 'vitest';
import type { ContextMenuParams } from 'electron';
import { buildContextMenuTemplate } from './context-menu';

const baseFlags: ContextMenuParams['editFlags'] = {
  canUndo: true,
  canRedo: false,
  canCut: true,
  canCopy: true,
  canPaste: true,
  canDelete: true,
  canSelectAll: true,
  canEditRichly: true,
};

const handlers = () => ({
  replaceMisspelling: vi.fn(),
  addWordToDictionary: vi.fn(),
  format: vi.fn(),
});

describe('native text & spellcheck context menu', () => {
  it('returns null outside editable text with no selection so custom renderer menus show', () => {
    const template = buildContextMenuTemplate(
      { isEditable: false, misspelledWord: '', dictionarySuggestions: [], selectionText: '', editFlags: baseFlags },
      handlers(),
    );
    expect(template).toBeNull();
  });

  it('includes spelling suggestions, add-to-dictionary, editing roles, and Format submenu for misspelled editable text', () => {
    const h = handlers();
    const template = buildContextMenuTemplate(
      { isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'tea'], selectionText: 'teh', editFlags: baseFlags },
      h,
    );
    expect(template).not.toBeNull();
    const labels = template!.map((i) => i.label ?? i.role ?? i.type);
    expect(labels).toContain('the');
    expect(labels).toContain('tea');
    expect(labels).toContain('Add "teh" to Dictionary');
    expect(labels).toContain('cut');
    expect(labels).toContain('copy');
    expect(labels).toContain('paste');
    expect(labels).toContain('Format');

    const fix = template!.find((i) => i.label === 'the')!;
    fix.click?.(undefined as never, undefined as never, undefined as never);
    expect(h.replaceMisspelling).toHaveBeenCalledWith('the');

    const add = template!.find((i) => i.label === 'Add "teh" to Dictionary')!;
    add.click?.(undefined as never, undefined as never, undefined as never);
    expect(h.addWordToDictionary).toHaveBeenCalledWith('teh');

    const formatMenu = template!.find((i) => i.label === 'Format')!.submenu as { label?: string; click?: () => void }[];
    formatMenu.find((i) => i.label === 'Bold')!.click?.();
    expect(h.format).toHaveBeenCalledWith('bold');
  });

  it('offers Copy when right-clicking selected read-only text', () => {
    const template = buildContextMenuTemplate(
      { isEditable: false, misspelledWord: '', dictionarySuggestions: [], selectionText: 'hello world', editFlags: baseFlags },
      handlers(),
    );
    expect(template).toEqual([{ role: 'copy', enabled: true }]);
  });
});
