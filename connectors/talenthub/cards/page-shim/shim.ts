// Gives a TalentHub page `google.script.run`, which only exists inside Google's own page. A call posts a message to
// the card that shows the page; the card runs it through the hub and posts the answer back. The page keeps using
// withSuccessHandler / withFailureHandler / withUserObject as it does in Apps Script. A click on a web link is handed to
// the card too: the page's links open a new tab, which its sandboxed frame may not do.
import { ACTION_FN_PATTERN, MAX_ACTION_PARAMS_BYTES, paramsBytes, readActionReply, TOO_LARGE_MESSAGE, WEB_LINK_PATTERN } from '../page/protocol';

/** The part of a click the shim reads. */
export interface ShimClick {
  defaultPrevented: boolean;
  isTrusted: boolean;
  target: unknown;
  preventDefault(): void;
}

/** The part of the page's window the shim uses, so a test can give it a fake one. */
export interface ShimWindow {
  parent: { postMessage(message: unknown, targetOrigin: string): void };
  addEventListener(type: 'message' | 'click', listener: (event: { source: unknown; data: unknown } & ShimClick) => void): void;
  google?: { script?: Record<string, unknown> };
}

type Handler = (value: unknown, userObject: unknown) => void;
interface Chain {
  ok?: Handler;
  fail?: Handler;
  user?: unknown;
}

export const UNSUPPORTED_MESSAGE = 'Hàm này không dùng được trong khung chat.';
export { TOO_LARGE_MESSAGE };

/** What a failure handler gets: a real Error, as in Apps Script. */
const failure = (message: string) => Object.assign(new Error(message), { name: 'Error' });

export function installShim(win: ShimWindow): void {
  let nextId = 1;
  const pending = new Map<number, Chain>();

  win.addEventListener('message', (event) => {
    // Only the card that shows this page may answer it.
    if (event.source !== win.parent) return;
    const reply = readActionReply(event.data);
    const chain = reply && pending.get(reply.id);
    if (!reply || !chain) return;
    pending.delete(reply.id);
    if (reply.ok) chain.ok?.(reply.result, chain.user);
    else chain.fail?.(failure(reply.message), chain.user);
  });

  // On the window, not the document: the shim runs before the page's scripts, and a listener of the document would run
  // before the page's own there, so a click the page cancels would still open the link.
  win.addEventListener('click', (event) => {
    if (event.defaultPrevented || !event.isTrusted) return;
    const target = event.target as { closest?: (selector: string) => { getAttribute(name: string): string | null } | null } | null;
    const url = target?.closest?.('a[href]')?.getAttribute('href')?.trim();
    if (!url || !WEB_LINK_PATTERN.test(url)) return;
    event.preventDefault();
    win.parent.postMessage({ sappHubOpen: true, url }, '*');
  });

  const failLater = (chain: Chain, message: string) => {
    setTimeout(() => chain.fail?.(failure(message), chain.user), 0);
  };

  const call = (fn: string, args: unknown[], chain: Chain) => {
    if (!ACTION_FN_PATTERN.test(fn)) return failLater(chain, UNSUPPORTED_MESSAGE);
    if (paramsBytes(args) > MAX_ACTION_PARAMS_BYTES) return failLater(chain, TOO_LARGE_MESSAGE);
    const id = nextId++;
    pending.set(id, chain);
    try {
      win.parent.postMessage({ sappHubAction: true, id, fn, params: args }, '*');
    } catch {
      // Arguments the browser cannot copy (a function, a DOM node): the call never left the page.
      pending.delete(id);
      failLater(chain, UNSUPPORTED_MESSAGE);
    }
  };

  // Each withXxx returns a new runner, so handlers of one call never leak into the next, as in Apps Script.
  const runner = (chain: Chain): object =>
    new Proxy(
      {},
      {
        get(_target, name) {
          // A symbol or "then" must not look like a function to call, or the runner would be taken for a promise.
          if (typeof name !== 'string' || name === 'then') return undefined;
          if (name === 'withSuccessHandler') return (ok: Handler) => runner({ ...chain, ok });
          if (name === 'withFailureHandler') return (fail: Handler) => runner({ ...chain, fail });
          if (name === 'withUserObject') return (user: unknown) => runner({ ...chain, user });
          return (...args: unknown[]) => call(name, args, chain);
        },
      },
    );

  win.google ??= {};
  win.google.script ??= {};
  win.google.script.run = runner({});
}
