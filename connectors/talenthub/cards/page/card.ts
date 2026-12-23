// The page card's wiring to its host: each tool result, and the button's link. Kept apart from main.ts so tests can
// drive it with a fake App.
import type { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { PAGE_ACTION_TOOL, readActionRequest, type ActionReply } from './protocol';
import { renderLinkFailed, renderLoading, renderPage, type CardResult } from './render';

export const ACTION_FAILED_MESSAGE = 'Không thực hiện được thao tác trên TalentHub.';

/** The part of the MCP Apps `App` the card uses, typed from the SDK so an API change fails the typecheck. */
export type PageCardApp = Pick<App, 'ontoolresult' | 'connect' | 'openLink' | 'callServerTool'>;

function messageOf(result: { content?: unknown }): string {
  const block = Array.isArray(result.content)
    ? result.content.find((c) => typeof c === 'object' && c !== null && (c as { type?: unknown }).type === 'text' && typeof (c as { text?: unknown }).text === 'string' && (c as { text: string }).text.trim() !== '')
    : undefined;
  return block ? (block as { text: string }).text : ACTION_FAILED_MESSAGE;
}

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

  // A page's `google.script.run` call: run only what the page's own frame sent, in the exact shape, then answer that frame.
  const view = root.ownerDocument.defaultView;
  view?.addEventListener('message', (event: MessageEvent) => {
    const frame = root.querySelector('iframe');
    const source = frame?.contentWindow;
    if (!frame || !source || event.source !== source) return;
    const request = readActionRequest(event.data);
    if (!request) return;
    const reply = (answer: ActionReply) => {
      // A reply for a page that has since been replaced by another result is dropped.
      if (root.querySelector('iframe') === frame) source.postMessage(answer, '*');
    };
    app.callServerTool({ name: PAGE_ACTION_TOOL, arguments: { fn: request.fn, params: request.params } }).then(
      (result) => {
        const structured = result.structuredContent as { result?: unknown } | undefined;
        if (result.isError || !structured || typeof structured !== 'object') {
          reply({ sappHubReply: true, id: request.id, ok: false, message: messageOf(result) });
        } else {
          reply({ sappHubReply: true, id: request.id, ok: true, result: structured.result });
        }
      },
      () => reply({ sappHubReply: true, id: request.id, ok: false, message: ACTION_FAILED_MESSAGE }),
    );
  });

  renderLoading(root);
  return app.connect().then(
    () => undefined,
    () => {
      // A page already drawn stays; only an empty card says the connection failed.
      if (!drawn) root.textContent = 'Không kết nối được với khung chat.';
    },
  );
}
