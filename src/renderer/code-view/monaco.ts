import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/editor/browser/coreCommands';
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard';
import 'monaco-editor/editor/contrib/comment/browser/comment';
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu';
import 'monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo';
import 'monaco-editor/editor/contrib/find/browser/findController';
import 'monaco-editor/editor/contrib/folding/browser/folding';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching';
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations';
import 'monaco-editor/editor/contrib/multicursor/browser/multicursor';
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations';
import 'monaco-editor/editor/browser/widget/diffEditor/diffEditor.contribution';
import 'monaco-editor/basic-languages/monaco.contribution';
import { createTokenizationSupport } from 'monaco-editor/languages/features/json/tokenization';
import 'monaco-codicon.css';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import { getConfig } from '../../shared/config';
import { baseToken, lengthToken, themeToken } from '../tokens';

/**
 * Monaco for Code/Raw View: the editor core, syntax highlighting, and the diff
 * editor. No language services: Monaco edits files, it is not an IDE (VISION §1
 * Non-Goals). Workers are bundled, nothing loads from a CDN (APP_CSP).
 */
// Use Monaco's offline tokenizer without starting the JSON language server.
monaco.languages.register({ id: 'json', extensions: ['.json', '.jsonc', '.har', '.webmanifest', '.page', '.canvas', '.ipynb', '.geojson', '.excalidraw'] });
monaco.languages.setTokensProvider('json', createTokenizationSupport(true));
self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

export const THEME = 'notes-app';

/** A token's current value on the root element: the theme engine's choice, or the compiled default. */
const live = (group: string, key: string, fallback: () => string) => getComputedStyle(document.documentElement).getPropertyValue(`--${group}-${key}`).trim() || fallback();
const color = (key: string) => {
  const value = live('color', key, () => themeToken('color', key));
  // Custom themes accept CSS colors, but Monaco interprets theme colors as hex only.
  return /^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(value) ? value : themeToken('color', key);
};

/** Dark or light Monaco base by the background's luminance, so a custom theme on either preset reads right. */
function isLight(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return getConfig().tokens.defaultTheme === 'light';
  const n = Number.parseInt(m[1]!, 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 128;
}

/** Bumped on every theme rebuild: Monaco's token classes (`mtkN`) index the theme's colour map, so colourized HTML is only good for one version. */
let themeVersion = 0;

/** Monaco follows the tokens (Phase 3 task 3b.6): its theme is rebuilt from the root's custom properties. */
function syncTheme(): void {
  themeVersion++;
  monaco.editor.defineTheme(THEME, {
    base: isLight(color('bg')) ? 'vs' : 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': color('bg'),
      'editor.foreground': color('text'),
      'editorLineNumber.foreground': color('text-faint'),
      'editorCursor.foreground': color('accent'),
      'editor.selectionBackground': color('surface-hover'),
      'editorWidget.background': color('surface-raised'),
      'editorWidget.border': color('border-strong'),
      // The shadow under the top edge when scrolled, drawn in the background colour so it doesn't show.
      'scrollbar.shadow': color('bg'),
      'scrollbarSlider.background': color('scrollbar-thumb'),
      'scrollbarSlider.hoverBackground': color('scrollbar-thumb-hover'),
      'scrollbarSlider.activeBackground': color('scrollbar-thumb-active'),
    },
  });
  monaco.editor.setTheme(THEME);
}

/** Options for a new editor, with the fonts in force now. */
export function editorOptions(): monaco.editor.IStandaloneEditorConstructionOptions {
  return {
    theme: THEME,
    automaticLayout: true,
    fontFamily: live('font', 'mono', () => baseToken('font', 'mono')),
    fontSize: Number.parseFloat(live('font', 'size-md', () => String(lengthToken('font', 'size-md')))),
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    wordWrap: 'on',
    unicodeHighlight: { ambiguousCharacters: false },
  };
}

syncTheme();
// The theme engine changes the root's data-theme and inline custom properties; open editors follow.
new MutationObserver(() => {
  syncTheme();
  const { fontFamily, fontSize } = editorOptions();
  for (const editor of monaco.editor.getEditors()) editor.updateOptions({ fontFamily, fontSize });
}).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] });

/** Language id from a file name, or plaintext. */
export function languageFor(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
  if (['.js', '.mjs', '.cjs', '.jsx'].includes(ext)) return 'javascript';
  if (['.ts', '.mts', '.cts', '.tsx'].includes(ext)) return 'typescript';
  const match = monaco.languages.getLanguages().find((l) => l.extensions?.includes(ext) || l.filenames?.some((f) => f.toLowerCase() === name));
  return match?.id ?? 'plaintext';
}

const COLORIZE_CACHE_LIMIT = 200;
const colorized = new Map<string, string[]>();

/**
 * Board code cards (Phase 5 decision 32, ported from StrataCanvas
 * `CodePreview.tsx`): `text` coloured as `path`'s language in Code view's
 * theme, one HTML string per line. Monaco escapes the text; the markup is only
 * `<span class="mtkN">`. Cached by theme version, language and text.
 */
export async function colorizeLines(text: string, path: string): Promise<string[]> {
  const language = languageFor(path);
  const key = `${themeVersion}\u0000${language}\u0000${text}`;
  const hit = colorized.get(key);
  if (hit) return hit;
  const html = await monaco.editor.colorize(text, language, { tabSize: 2 });
  const lines = html.split('<br/>');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (colorized.size >= COLORIZE_CACHE_LIMIT) colorized.delete(colorized.keys().next().value!);
  colorized.set(key, lines);
  return lines;
}

export { monaco };
