// The page card's wiring to its host: each tool result, and the button's link. Kept apart from main.ts so tests can
// drive it with a fake App.
import type { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { readPageMeta } from './meta';
import {
  ACTION_FAILED_MESSAGE,
  ACTION_META_KEY,
  CARD_ACTION_TIMEOUT_MS,
  MAX_ACTIONS_IN_FLIGHT,
  MAX_ACTIONS_WAITING,
  PAGE_ACTION_TOOL,
  readActionRequest,
  readOpenRequest,
  TOO_LARGE_MESSAGE,
  type ActionReply,
} from './protocol';
import { renderLinkFailed, renderLoading, renderPage, safeLink, type CardResult } from './render';

export { ACTION_FAILED_MESSAGE };

/** The part of the MCP Apps `App` the card uses, typed from the SDK so an API change fails the typecheck. */
export type PageCardApp = Pick<App, 'ontoolresult' | 'connect' | 'openLink' | 'callServerTool'>;

/** The action's result from `_meta`, where the hub puts it; `found` is false when it is not there. */
function actionResult(meta: unknown): { found: boolean; result?: unknown } {
  const value = typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>)[ACTION_META_KEY] : undefined;
  return typeof value === 'object' && value !== null && 'result' in value ? { found: true, result: (value as { result: unknown }).result } : { found: false };
}

/** Whether a failed call says the request was too large: the hub answers HTTP 413 above its body limit. */
function looksTooLarge(err: unknown): boolean {
  return err instanceof Error && /\b413\b|payload too large|request entity too large/i.test(err.message);
}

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
  // The token the hub gave this page's card; a new result brings the new page's own.
  let token: string | undefined;
  app.ontoolresult = (result: CardResult) => {
    drawn = true;
    token = readPageMeta(result._meta).token;
    renderPage(root, result, open);
  };

  // Calls wait their turn: each one holds a slot of the hub for as long as TalentHub takes, so a page that fires
  // many at once must not take every slot. A call whose page has been replaced while it waited is dropped.
  let running = 0;
  const waiting: (() => void)[] = [];
  const pump = () => {
    while (running < MAX_ACTIONS_IN_FLIGHT && waiting.length > 0) {
      running += 1;
      waiting.shift()!();
    }
  };

  // A page's `google.script.run` call: run only what the page's own frame sent, in the exact shape, then answer that frame.
  const view = root.ownerDocument.defaultView;
  view?.addEventListener('message', (event: MessageEvent) => {
    const frame = root.querySelector('iframe');
    const source = frame?.contentWindow;
    if (!frame || !source || event.source !== source) return;
    const link = safeLink(readOpenRequest(event.data));
    if (link) {
      // A click in the frame counts as one in this window too. Without a recent one, a script of the page is asking.
      // This does not stop a script that waits for any click, and a browser that cannot tell is let through.
      if (view.navigator.userActivation?.isActive !== false) open(link);
      return;
    }
    const request = readActionRequest(event.data);
    if (!request) return;
    const current = () => root.querySelector('iframe') === frame;
    const reply = (answer: ActionReply) => {
      // A reply for a page that has since been replaced by another result is dropped.
      if (current()) source.postMessage(answer, '*');
    };
    const fail = (message: string) => reply({ sappHubReply: true, id: request.id, ok: false, message });
    const pageToken = token;
    if (!pageToken || waiting.length >= MAX_ACTIONS_WAITING) return fail(ACTION_FAILED_MESSAGE);
    waiting.push(() => {
      const done = () => {
        running -= 1;
        pump();
      };
      if (!current()) return done();
      // The wait is longer than the hub's own, so an action that takes a minute is not shown as failed while it still writes.
      // `new Promise` turns a throw before any promise exists into a failed call, so the slot is always freed.
      new Promise<Awaited<ReturnType<PageCardApp['callServerTool']>>>((resolve) =>
        resolve(
          app.callServerTool(
            { name: PAGE_ACTION_TOOL, arguments: { fn: request.fn, params: request.params, token: pageToken } },
            { timeout: CARD_ACTION_TIMEOUT_MS },
          ),
        ),
      )
        .then(
          (result) => {
            const found = actionResult(result._meta);
            if (result.isError) fail(messageOf(result));
            else if (!found.found) fail(ACTION_FAILED_MESSAGE);
            else reply({ sappHubReply: true, id: request.id, ok: true, result: found.result });
          },
          (err: unknown) => fail(looksTooLarge(err) ? TOO_LARGE_MESSAGE : ACTION_FAILED_MESSAGE),
        )
        .finally(done);
    });
    pump();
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
