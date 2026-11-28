import type { CanvasLinkNode } from '../../../contracts/canvas';
import { youtubeEmbedUrl } from '../../../shared/youtube';

/** The embed frame's sandbox: YouTube's own origin (never the app's), popups to the system browser (Phase 5 decision 35). */
const YOUTUBE_SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-presentation';
const YOUTUBE_ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';

/**
 * A JSON Canvas link node: the URL, opened in the system browser. A YouTube
 * video link plays in the card from the privacy-enhanced host, taking input
 * only while the card is entered (Phase 5 decisions 29, 33).
 */
export function LinkCard({ node, entered }: { node: CanvasLinkNode; entered: boolean }) {
  let host = node.url;
  try {
    host = new URL(node.url).host || node.url;
  } catch {
    // Not a URL; show it as written.
  }
  const embed = youtubeEmbedUrl(node.url);
  return (
    <div className="wb-file">
      <div className="wb-file__header">
        <span className="wb-file__name" title={node.url}>
          {embed ? 'YouTube' : host}
        </span>
        <button type="button" className="wb-file__action" data-no-drag onClick={() => window.open(node.url, '_blank')}>
          Open
        </button>
      </div>
      {embed ? (
        <div className="wb-file__body wb-file__live" data-card-body>
          <iframe
            className="wb-file__frame"
            src={embed}
            title={node.url}
            sandbox={YOUTUBE_SANDBOX}
            allow={YOUTUBE_ALLOW}
            allowFullScreen
            data-testid="card-youtube"
            data-entered={entered || undefined}
          />
        </div>
      ) : (
        <div className="wb-file__body wb-file__body--center" data-card-body>
          <span className="wb-file__url">{node.url}</span>
        </div>
      )}
    </div>
  );
}
