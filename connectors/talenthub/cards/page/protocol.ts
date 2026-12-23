// The messages between a TalentHub page (in its sandboxed frame) and the page card, and the limits both sides check.
// No DOM and no imports: the shim that runs in the page, the card and the server code all import it.

/** The tool a page's buttons call through the card; the hub serves it to cards only. */
export const PAGE_ACTION_TOOL = 'talenthub_page_action';

/** The page's api functions a button may call: the same pattern TalentHub's `mcp_action` accepts. */
export const ACTION_FN_PATTERN = /^api[A-Za-z0-9_]{1,60}$/;

/** The largest parameters one action may carry, as JSON text (4 MB); checked by the shim, the card and the tool. */
export const MAX_ACTION_PARAMS_CHARS = 4 * 1024 * 1024;

/** What the frame posts to the card: run `fn` with `params`, answer with the same `id`. */
export interface ActionRequest {
  sappHubAction: true;
  id: number;
  fn: string;
  params: unknown[];
}

/** What the card posts back to the frame. */
export type ActionReply =
  | { sappHubReply: true; id: number; ok: true; result: unknown }
  | { sappHubReply: true; id: number; ok: false; message: string };

/** The JSON text size of params, or Infinity when they are not JSON at all. */
export function paramsChars(params: unknown[]): number {
  try {
    return JSON.stringify(params)?.length ?? Infinity;
  } catch {
    return Infinity;
  }
}

/** The request in a message the frame sent, or nothing when the message is not exactly that shape, or too large. */
export function readActionRequest(data: unknown): ActionRequest | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { sappHubAction, id, fn, params } = data as Record<string, unknown>;
  if (sappHubAction !== true || typeof id !== 'number' || !Number.isSafeInteger(id)) return undefined;
  if (typeof fn !== 'string' || !ACTION_FN_PATTERN.test(fn)) return undefined;
  if (!Array.isArray(params) || paramsChars(params) > MAX_ACTION_PARAMS_CHARS) return undefined;
  return { sappHubAction: true, id, fn, params };
}

/** The reply in a message the card sent, or nothing when it is not exactly that shape. */
export function readActionReply(data: unknown): ActionReply | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { sappHubReply, id, ok, result, message } = data as Record<string, unknown>;
  if (sappHubReply !== true || typeof id !== 'number') return undefined;
  if (ok === true) return { sappHubReply: true, id, ok: true, result };
  if (ok === false && typeof message === 'string') return { sappHubReply: true, id, ok: false, message };
  return undefined;
}
