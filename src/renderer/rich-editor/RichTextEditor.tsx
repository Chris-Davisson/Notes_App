import { useEffect, useRef, useState } from 'react';
import type { RichTextEditorProps } from '../../contracts/rich-editor';
import type { ViewServices } from '../../contracts/view-renderers';
import { behavior } from '../../shared/config';
import { openExternal } from './context';
import { detectEolOf } from './eol';
import { holdRichCommands } from './palette';
import { RichSurface } from './surface';
import './rich-editor.css';

let editors = 0;

/**
 * Block: rich-editor. A board text card's editor (Phase 4 decision 12): the
 * card's Markdown in the rich editor, written back through `onChange` at each
 * save point. Links and images resolve from the board's folder.
 */
export function RichTextEditor({ text, boardPath, onChange, services }: RichTextEditorProps & { services: ViewServices }) {
  const host = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<RichSurface | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const latest = useRef(text);
  latest.current = text;
  // Markdown the rich schema cannot hold edits as source, as Phase 2's text area did.
  const [raw, setRaw] = useState(false);

  useEffect(() => {
    if (raw || !host.current) return;
    const surface = new RichSurface({
      host: host.current,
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
      onText: (t) => change.current(/\r?\n$/.test(latest.current) ? t : t.replace(/\r?\n$/, '')),
      // A card's Markdown is short and has no other bytes to protect: a whole-file save is written.
      onHeld: (held) => {
        if (held) void surface.acceptHeld();
      },
      onGateFailed: () => setRaw(true),
      onFrontmatter: () => {},
      onPainted: () => {},
    });
    surfaceRef.current = surface;
    const releaseCommands = holdRichCommands(services);
    void surface.start();
    return () => {
      releaseCommands();
      surfaceRef.current = null;
      void surface.close();
    };
    // One surface per entered card; later text arrives through setText below.
  }, [boardPath, services, raw]);

  useEffect(() => {
    surfaceRef.current?.setText(text, detectEolOf(text));
  }, [text]);

  if (raw) {
    return <textarea className="wb-text wb-text--editing" data-card-body spellCheck={false} autoFocus value={text} onChange={(e) => onChange(e.target.value)} />;
  }
  return <div ref={host} className="rich-card" data-testid="rich-card-editor" />;
}
