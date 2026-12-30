// The page card's wiring to its host: each tool result, and the button's link. Kept apart from main.ts so tests can
// drive it with a fake App.
import type { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { readPageMeta } from './meta';
import {
  ACTION_FAILED_MESSAGE,
  ACTION_META_KEY,
  CARD_ACTION_TIMEOUT_MS,
  CARD_STATUS_TIMEOUT_MS,
  DONE_UNSEEN_MESSAGE,
  FAILED_UNSEEN_MESSAGE,
  MAX_ACTIONS_IN_FLIGHT,
  MAX_ACTIONS_WAITING,
  MAX_STATUS_FAILURES,
  PAGE_ACTION_STATUS_TOOL,
  PAGE_ACTION_TOOL,
  PRESS_STATES,
  readActionRequest,
  readOpenRequest,
  RESULT_UNKNOWN_MESSAGE,
  STATUS_WAITS_MS,
  TOO_LARGE_MESSAGE,
  type ActionReply,
  type PressState,
} from './protocol';
import { renderChecking, renderLinkFailed, renderLoading, renderPage, safeLink, type CardResult } from './render';

export { ACTION_FAILED_MESSAGE };

/** The part of the MCP Apps `App` the card uses, typed from the SDK so an API change fails the typecheck. */
export type PageCardApp = Pick<App, 'ontoolresult' | 'connect' | 'openLink' | 'callServerTool'>;

/** The action's result from `_meta`, where the hub puts it; `found` is false when it is not there. */
function actionResult(meta: unknown): { found: boolean; result?: unknown } {
  const value = typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>)[ACTION_META_KEY] : undefined;
  return typeof value === 'object' && value !== null && 'result' in value ? { found: true, result: (value as { result: unknown }).result } : { found: false };
}

/** The state in a status answer's `_meta`, or nothing when there is none. */
function pressState(meta: unknown): PressState | undefined {
  const value = typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>)[ACTION_META_KEY] : undefined;
  const state = typeof value === 'object' && value !== null ? (value as { state?: unknown }).state : undefined;
  return PRESS_STATES.find((known) => known === state);
}

/** A new id for one press: 32 hex digits. `randomUUID` is missing where the host's page is not a secure context. */
function newPressId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** What the page is told of a call. */
type Outcome = { ok: true; result: unknown } | { ok: false; message: string };

/** Whether a failed call says the request was too large: the hub answers HTTP 413 above its body limit. */
function looksTooLarge(err: unknown): boolean {
  return err instanceof Error && /\b413\b|payload too large|request entity too large/i.test(err.message);
}

/** The text of a result, or nothing when it has none: a call that failed on the way comes back as an error with no text. */
function messageOf(result: { content?: unknown }): string | undefined {
  const block = Array.isArray(result.content)
    ? result.content.find((c) => typeof c === 'object' && c !== null && (c as { type?: unknown }).type === 'text' && typeof (c as { text?: unknown }).text === 'string' && (c as { text: string }).text.trim() !== '')
    : undefined;
  return block ? (block as { text: string }).text : undefined;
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
  // Presses of the page now shown whose result nobody knows, by function and params: the same press again asks what
  // became of the first one and never runs a second. Opening the page again starts afresh.
  let unresolved = new Map<string, string>();
  app.ontoolresult = (result: CardResult) => {
    drawn = true;
    token = readPageMeta(result._meta).token;
    unresolved = new Map();
    renderPage(root, result, open);
  };

  /** One question to TalentHub about a press; nothing when no usable answer came. */
  const askState = async (pressId: string, pageToken: string): Promise<PressState | undefined> => {
    try {
      const answer = await app.callServerTool(
        { name: PAGE_ACTION_STATUS_TOOL, arguments: { pressId, token: pageToken } },
        { timeout: CARD_STATUS_TIMEOUT_MS },
      );
      return answer.isError ? undefined : pressState(answer._meta);
    } catch {
      return undefined;
    }
  };

  let checking = 0;
  /** Asks until the press has ended, TalentHub stops answering, or the page is gone. */
  const settle = async (pressId: string, pageToken: string, current: () => boolean): Promise<PressState | undefined> => {
    checking += 1;
    renderChecking(root, true);
    try {
      let failures = 0;
      for (const ms of STATUS_WAITS_MS) {
        if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
        if (!current()) return undefined;
        const state = await askState(pressId, pageToken);
        if (state !== undefined && state !== 'RUNNING') return state;
        failures = state === undefined ? failures + 1 : 0;
        if (failures >= MAX_STATUS_FAILURES) return undefined;
      }
      return undefined;
    } finally {
      checking -= 1;
      if (current()) renderChecking(root, checking > 0);
    }
  };

  /** Runs one press, at most once. Without a sure answer it asks TalentHub what became of it, and never runs it again. */
  const act = async (fn: string, params: unknown[], pageToken: string, current: () => boolean): Promise<Outcome> => {
    const open = unresolved;
    const press = JSON.stringify([fn, params]);
    const outcomeOf = (state: PressState | undefined): Outcome => {
      if (state === 'FAILED') {
        // Ended with TalentHub's own error: the person may press again.
        open.delete(press);
        return { ok: false, message: FAILED_UNSEEN_MESSAGE };
      }
      // NOT_RUN is not a promise that nothing was written (see PRESS_STATES), so it stays held back like UNKNOWN.
      return { ok: false, message: state === 'DONE' ? DONE_UNSEEN_MESSAGE : RESULT_UNKNOWN_MESSAGE };
    };
    const earlier = open.get(press);
    if (earlier !== undefined) return outcomeOf(await askState(earlier, pageToken));

    const pressId = newPressId();
    try {
      // The wait is longer than the hub's own, so an action that takes a minute is not cut short while it still writes.
      const result = await app.callServerTool(
        { name: PAGE_ACTION_TOOL, arguments: { fn, params, pressId, token: pageToken } },
        { timeout: CARD_ACTION_TIMEOUT_MS },
      );
      const found = actionResult(result._meta);
      if (!result.isError && found.found) return { ok: true, result: found.result };
      const message = messageOf(result);
      if (result.isError && message !== undefined && message !== RESULT_UNKNOWN_MESSAGE) {
        // A refusal of the hub or TalentHub, or the host's own words for a wait it gave up: only TalentHub can tell.
        const state = await askState(pressId, pageToken);
        if (state === undefined || state === 'FAILED' || state === 'NOT_RUN') return { ok: false, message };
      }
    } catch (err) {
      if (looksTooLarge(err)) return { ok: false, message: TOO_LARGE_MESSAGE };
    }
    open.set(press, pressId);
    return outcomeOf(await settle(pressId, pageToken, current));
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
      act(request.fn, request.params, pageToken, current)
        .then(
          (outcome) => reply({ sappHubReply: true, id: request.id, ...outcome }),
          () => fail(RESULT_UNKNOWN_MESSAGE),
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
