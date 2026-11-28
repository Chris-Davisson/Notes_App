import type { CanvasTextNode } from '../../../contracts/canvas';
import { useBoard } from '../context';
import { renderMarkdown } from '../markdown';

/**
 * A JSON Canvas text node. Inert, it shows its Markdown formatted with the
 * rich editor's styles; entered, it edits in the rich editor (Phase 4 decision 12).
 */
export function TextCard({ node, entered, onEditText }: { node: CanvasTextNode; entered: boolean; onEditText(id: string, text: string): void }) {
  const board = useBoard();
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
