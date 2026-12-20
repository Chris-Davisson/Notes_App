import { editorHistory } from '../buffer-store/editor-history';
import { TextSelection } from 'prosemirror-state';
import { useEffect, useRef, useState } from 'react';
import type { RichTextEditorProps } from '../../contracts/rich-editor';
import type { ViewServices } from '../../contracts/view-renderers';
import { behavior } from '../../shared/config';
import { formatHandlerForAdapter, setActiveFormatHandler } from '../view-renderers/active-format';
import { openExternal } from './context';
import { detectEolOf } from './eol';
import { richAdapter } from './format';
import { holdRichCommands } from './palette';
import { RichSurface } from './surface';
import './rich-editor.css';

let editors = 0;

/**
 * Block: rich-editor. A board text card's editor (Phase 4 decision 12): the
 * card's Markdown in the rich editor, written back through `onChange` at each
 * save point. Links and images resolve from the board's folder.
 */
export function RichTextEditor({ text, boardPath, onChange, initialCoords, onBlur, autoHeight, services }: RichTextEditorProps & { services: ViewServices }) {
  const host = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<RichSurface | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const blur = useRef(onBlur);
  blur.current = onBlur;
  const coords = useRef(initialCoords);
  coords.current = initialCoords;
  const latest = useRef(text);
  latest.current = text;
  // Markdown the rich schema cannot hold edits as source, as Phase 2's text area did.
  const [raw, setRaw] = useState(false);

  useEffect(() => {
    if (raw || !host.current) return;
    let closed = false;
    let hadFocus = false;
    let releaseFormat: (() => void) | null = null;
    const emitText = (t: string) => change.current(/\r?\n$/.test(latest.current) ? t : t.replace(/\r?\n$/, ''));
    const surface = new RichSurface({
      host: host.current,
      history: editorHistory(services.buffers),
      kind: 'md',
      key: `card:${++editors}`,
      text,
      eol: detectEolOf(text),
      ctx: {
        basePath: boardPath,
        workspaceId: services.workspaceId,
        files: services.files,
        definitions: () => ({}),
        open: (p) => services.open(p),
        openExternal,
      },
      saveDebounceMs: behavior('richSaveDebounceMs'),
      autoFocus: true,
      // A card's text has no final line break unless it had one: md-bridge ends a document it wrote whole with one.
      onText: emitText,
      // A card's Markdown is short and has no other bytes to protect: a whole-file save is written.
      onHeld: (held) => {
        if (held) void surface.acceptHeld();
      },
      onGateFailed: () => setRaw(true),
      onFrontmatter: () => {},
      onPainted: () => {
        const view = surface.editorView();
        const at = coords.current;
        if (!view || !at) return;
        const hit = view.posAtCoords(at);
        if (!hit) return;
        try {
          const sel = TextSelection.near(view.state.doc.resolve(hit.pos));
          view.dispatch(view.state.tr.setSelection(sel).setMeta('addToHistory', false));
        } catch {
          // Document position could not be resolved; keep default selection.
        }
      },
      onFocusChange: (focused) => {
        if (focused) {
          hadFocus = true;
          releaseFormat?.();
          releaseFormat = setActiveFormatHandler(formatHandlerForAdapter(adapter), host.current);
          return;
        }
        if (!hadFocus || closed || !blur.current) return;
        void surface.flush().then(() => {
          const held = surface.heldSave();
          if (held) emitText(held.text);
          blur.current?.();
        });
      },
    });
    const adapter = richAdapter(surface, new Set());
    releaseFormat = setActiveFormatHandler(formatHandlerForAdapter(adapter), host.current);
    surfaceRef.current = surface;
    const releaseCommands = holdRichCommands(services);
    void surface.start().catch(() => {
      if (!closed) setRaw(true);
    });
    return () => {
      closed = true;
      releaseFormat?.();
      releaseCommands();
      surfaceRef.current = null;
      // Flush pending typing on unmount, but never fire onBlur here (React StrictMode runs cleanup on initial mount).
      void surface
        .flush()
        .then(() => {
          const held = surface.heldSave();
          if (held) emitText(held.text);
        })
        .finally(() => surface.destroy());
    };
    // One surface per entered card; later text arrives through setText below.
  }, [boardPath, services, raw]);

  useEffect(() => {
    surfaceRef.current?.setText(text, detectEolOf(text));
  }, [text]);

  if (raw) {
    return (
      <textarea
        className={`wb-text wb-text--editing${autoHeight ? ' is-auto-height' : ''}`}
        data-card-body
        spellCheck
        autoFocus
        value={text}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => onBlur?.()}
      />
    );
  }
  return <div ref={host} className={`rich-card${autoHeight ? ' rich-card--auto' : ''}`} data-testid="rich-card-editor" />;
}
