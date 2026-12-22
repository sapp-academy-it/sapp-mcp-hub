// The page card's wiring to its host: each tool result, and the button's link. Kept apart from main.ts so tests can
// drive it with a fake App.
import type { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { renderLinkFailed, renderLoading, renderPage, type CardResult } from './render';

/** The part of the MCP Apps `App` the card uses, typed from the SDK so an API change fails the typecheck. */
export type PageCardApp = Pick<App, 'ontoolresult' | 'connect' | 'openLink'>;

/** Wires the card to the host. The handler is set before connecting, so no result is missed; the latest one wins. */
export function startPageCard(app: PageCardApp, root: HTMLElement): Promise<void> {
  let drawn = false;
  const open = (url: string) => {
    app.openLink({ url }).then(
      (answer) => {
        if (answer?.isError) renderLinkFailed(root, url);
      },
      () => renderLinkFailed(root, url),
    );
  };
  app.ontoolresult = (result: CardResult) => {
    drawn = true;
    renderPage(root, result, open);
  };

  renderLoading(root);
  return app.connect().then(
    () => undefined,
    () => {
      // A page already drawn stays; only an empty card says the connection failed.
      if (!drawn) root.textContent = 'Không kết nối được với khung chat.';
    },
  );
}
