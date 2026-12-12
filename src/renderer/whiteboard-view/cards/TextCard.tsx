import { useEffect, useMemo, useState } from 'react';
import type { CanvasTextNode } from '../../../contracts/canvas';
import { useBoard } from '../context';
import { extractInlineWebPage } from '../inline-web';
import { renderMarkdown } from '../markdown';
import { InlineWebFrame } from './InlineWebFrame';

/**
 * A JSON Canvas text node.
 * - If the text holds a self-contained internal web page (HTML + internal CSS/JS,
 *   raw or fenced), renders live in a strict offline sandbox (`InlineWebFrame`)
 *   with an Edit/Preview switch for its raw source.
 * - Otherwise renders formatted Markdown inert and edits in the rich editor when entered.
 */
export function TextCard({
  node,
  entered,
  onEnter,
  onEditText,
}: {
  node: CanvasTextNode;
  entered: boolean;
  onEnter(id: string): void;
  onEditText(id: string, text: string): void;
}) {
  const board = useBoard();
  const inlineWeb = useMemo(() => extractInlineWebPage(node.text), [node.text]);
  const [editingCode, setEditingCode] = useState(false);

  // Leaving the card returns an inline web card from source editing back to its live rendered view.
  useEffect(() => {
    if (!entered) setEditingCode(false);
  }, [entered]);

  if (inlineWeb || editingCode) {
    const title = inlineWeb?.title ?? 'HTML Page';
    const showCode = editingCode && entered;
    return (
      <div className="wb-file">
        <div className="wb-file__header" title={title}>
          <span className="wb-file__name">{title}</span>
          <button
            type="button"
            className="wb-file__action"
            data-no-drag
            data-testid="inline-web-toggle"
            onClick={(e) => {
              e.stopPropagation();
              if (!entered) onEnter(node.id);
              setEditingCode((cur) => (entered ? !cur : true));
            }}
          >
            {showCode ? 'Preview' : 'Edit'}
          </button>
        </div>
        {showCode ? (
          <textarea
            className="wb-text wb-text--editing wb-inline-web__code"
            data-card-body
            data-testid="inline-web-code"
            spellCheck={false}
            autoFocus
            value={node.text}
            onChange={(e) => onEditText(node.id, e.target.value)}
          />
        ) : (
          <InlineWebFrame html={inlineWeb!.html} title={title} />
        )}
      </div>
    );
  }

  if (entered) {
    return (
      <div className="wb-text wb-text--editing" data-card-body>
        {board.renderTextEditor({ text: node.text, boardPath: board.boardPath, onChange: (text) => onEditText(node.id, text) })}
      </div>
    );
  }
  return (
    <div className="wb-text rich-doc rich-doc--card" data-card-body>
      {renderMarkdown(node.text, { boardPath: board.boardPath, workspaceId: board.workspaceId, files: board.files })}
    </div>
  );
}
