// The messages between a TalentHub page (in its sandboxed frame) and the page card, and the limits both sides check.
// No DOM and no imports: the shim that runs in the page, the card and the server code all import it.

/** The tool a page's buttons call through the card; the hub serves it to cards only. */
export const PAGE_ACTION_TOOL = 'talenthub_page_action';

/** The tool the card asks what became of a press it got no answer for; the hub serves it to cards only. */
export const PAGE_ACTION_STATUS_TOOL = 'talenthub_page_action_status';

/** The id the card gives each press: TalentHub runs one id at most once per user. */
export const PRESS_ID_PATTERN = /^[0-9a-f]{32}$/;

/**
 * What TalentHub says of a press. NOT_RUN: it remembers no such press, and closes the id, so a request that arrives later
 * does not run. It may still have run, since TalentHub's memory can drop an id early: the card treats it as not known.
 * UNKNOWN: Google cut the run off, nobody knows how much it wrote.
 */
export const PRESS_STATES = ['RUNNING', 'DONE', 'FAILED', 'UNKNOWN', 'NOT_RUN'] as const;
export type PressState = (typeof PRESS_STATES)[number];

/** How long the card waits for one status answer: longer than the hub's default wait for TalentHub (30 s). */
export const CARD_STATUS_TIMEOUT_MS = 35_000;

/** The waits before each status question, in ms: about 7.5 minutes, past the 7 after which TalentHub calls a run cut off. */
export const STATUS_WAITS_MS: readonly number[] = [0, 3_000, 5_000, 10_000, 15_000, ...Array<number>(14).fill(30_000)];

/** After this many status questions in a row without an answer the card stops asking. */
export const MAX_STATUS_FAILURES = 3;

/** The page's api functions a button may call: the same pattern TalentHub's `mcp_action` accepts. */
export const ACTION_FN_PATTERN = /^api[A-Za-z0-9_]{1,60}$/;

/** The links of the page the card opens: absolute http or https addresses only. */
export const WEB_LINK_PATTERN = /^https?:\/\//i;

/** The largest parameters one action may carry: 4 MB of UTF-8 as JSON text; checked by the shim, the card and the tool. */
export const MAX_ACTION_PARAMS_BYTES = 4 * 1024 * 1024;

/** How long the hub waits for TalentHub on an action: the most it allows. */
export const ACTION_TIMEOUT_MS = 120_000;

/** How long the card waits for the hub on an action: longer than the hub's own wait, so a slow write is not shown as a failure. */
export const CARD_ACTION_TIMEOUT_MS = ACTION_TIMEOUT_MS + 5_000;

/** The `_meta` key of an action's result: the result may hold candidate data, so it travels there and not in the text. */
export const ACTION_META_KEY = 'sapp/talenthub-action';

/** At most this many actions of one page run at once; the rest wait their turn in the card. */
export const MAX_ACTIONS_IN_FLIGHT = 2;

/** At most this many wait; a call beyond that fails at once. */
export const MAX_ACTIONS_WAITING = 20;

export const TOO_LARGE_MESSAGE = 'Dữ liệu gửi đi quá lớn.';
export const ACTION_FAILED_MESSAGE = 'Không thực hiện được thao tác trên TalentHub.';
export const RESULT_UNKNOWN_MESSAGE =
  'Chưa rõ kết quả: TalentHub có thể đã ghi thao tác này. Hãy mở lại trang để kiểm tra trước khi bấm lại.';
export const DONE_UNSEEN_MESSAGE =
  'TalentHub đã chạy xong thao tác này nhưng trang chưa nhận được kết quả. Đừng bấm lại, hãy mở lại trang để xem.';
export const FAILED_UNSEEN_MESSAGE =
  'TalentHub báo lỗi khi chạy thao tác này. Hãy mở lại trang để kiểm tra trước khi bấm lại.';
export const CHECKING_MESSAGE = 'Chưa nhận được kết quả, đang hỏi lại TalentHub…';

/** The capability token: only a page opened for this user may run actions (see src/page-token.ts). */
export const TOKEN_PATTERN = /^[0-9]{1,16}\.[0-9a-f]{8}\.[0-9a-f]{64}$/;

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

/** What the frame posts to the card when a person clicks a link: the frame itself may open no tab. */
export interface OpenRequest {
  sappHubOpen: true;
  url: string;
}

/** The longest address a page may ask the card to open. */
export const MAX_LINK_CHARS = 2048;

/** The address in a message the frame sent, or nothing when it is not an http or https open request. */
export function readOpenRequest(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { sappHubOpen, url } = data as Record<string, unknown>;
  if (sappHubOpen !== true || typeof url !== 'string' || url.length > MAX_LINK_CHARS) return undefined;
  return WEB_LINK_PATTERN.test(url) ? url : undefined;
}

/** The size of params as UTF-8 JSON text, or Infinity when they are not JSON at all. */
export function paramsBytes(params: unknown[]): number {
  try {
    const text = JSON.stringify(params);
    return text === undefined ? Infinity : new TextEncoder().encode(text).length;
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
  if (!Array.isArray(params) || paramsBytes(params) > MAX_ACTION_PARAMS_BYTES) return undefined;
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
