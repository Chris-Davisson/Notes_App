import { lazy, Suspense, useEffect, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { RichTextEditorProps } from '../../contracts/rich-editor';
import type { ViewServices } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';

const CodeView = lazy(() => import('../code-view/CodeView').then((m) => ({ default: m.CodeView })));
const MarkdownView = lazy(() => import('../markdown-view/MarkdownView').then((m) => ({ default: m.MarkdownView })));
const RichTextEditor = lazy(() => import('../rich-editor/RichTextEditor').then((m) => ({ default: m.RichTextEditor })));

const isNote = (path: WsPath) => fileKindOf(path) === 'note' || /\.txt$/i.test(path);

/**
 * The editor an entered file card mounts on a board, on the file's shared
 * buffer, held while the card is entered and released when it is left: the
 * Markdown editor for notes and `.txt` (Phase 8 decision 5, `enterCardRich`),
 * Monaco for code (Phase 3 decision 8, `enterCardMonaco`).
 */
export function CardEditor({ path, services }: { path: WsPath; services: ViewServices }) {
  const { buffers } = services;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void buffers.hold(path).then(
      () => live && setReady(true),
      () => live && setReady(false),
    );
    return () => {
      live = false;
      setReady(false);
      void buffers.release(path);
    };
  }, [buffers, path]);
  if (!ready) return null;
  return (
    <Suspense fallback={null}>
      {isNote(path) ? <MarkdownView path={path} services={services} autoFocus card /> : <CodeView path={path} buffers={buffers} autoFocus />}
    </Suspense>
  );
}

/** A board text card's rich editor (Phase 4 decision 12). */
export function TextCardEditor(props: RichTextEditorProps & { services: ViewServices }) {
  return (
    <Suspense fallback={null}>
      <RichTextEditor {...props} />
    </Suspense>
  );
}
