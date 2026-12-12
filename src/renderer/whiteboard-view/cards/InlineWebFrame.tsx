import { useEffect, useState } from 'react';
import { WEB_FRAME_SANDBOX, type WebMount } from '../../../contracts/web-sandbox';
import { useBoard } from '../context';

/**
 * Renders self-contained inline HTML/CSS/JS inside a dedicated `workspace-web://`
 * sandbox frame (strict offline `WEB_INLINE_CSP`, zero workspace file scope,
 * opaque origin). Shared by `.canvas` text cards and `.page` columns.
 */
export function InlineWebFrame({ html, title }: { html: string; title: string }) {
  const { mountInlineWeb, unmountInlineWeb } = useBoard();
  const [mount, setMount] = useState<WebMount | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let token: string | null = null;
    setMount(null);
    setError(null);
    mountInlineWeb(html).then(
      (m) => {
        if (!live) {
          void unmountInlineWeb(m.token);
          return;
        }
        token = m.token;
        setMount(m);
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
      if (token) void unmountInlineWeb(token);
    };
  }, [html, mountInlineWeb, unmountInlineWeb]);

  if (error) {
    return (
      <div className="wb-file__body wb-file__body--center wb-file__missing" data-card-body>
        <span>Could not render inline web page: {error}</span>
      </div>
    );
  }

  return (
    <div className="wb-file__body wb-file__live" data-card-body data-testid="card-inline-web">
      {mount && (
        <iframe
          className="wb-file__frame"
          data-testid="inline-web-frame"
          data-token={mount.token}
          sandbox={WEB_FRAME_SANDBOX}
          src={mount.url}
          title={title}
        />
      )}
    </div>
  );
}
