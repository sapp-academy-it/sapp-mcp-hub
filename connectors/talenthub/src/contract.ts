import { z } from 'zod';
import { ACTION_FN_PATTERN, MAX_ACTION_PARAMS_BYTES, paramsBytes, PRESS_ID_PATTERN, PRESS_STATES } from '../cards/page/protocol';

/**
 * The functions TalentHub's Apps Script exposes to the hub. CONTRACT.md describes the same thing for
 * the TalentHub side; change both together and raise the version on a breaking change.
 */
export const CONTRACT_VERSION = 1;

/** Every function gets one parameter: who is asking, and the tool's arguments. */
export interface ContractRequest<A> {
  version: number;
  caller: string;
  args: A;
}

/** Codes TalentHub may answer with; anything else counts as an upstream failure. */
export const CONTRACT_ERROR_CODES = ['NO_PERMISSION', 'NOT_FOUND', 'INVALID_INPUT'] as const;

/** The largest page `mcp_renderPage` may return; a larger one counts as a failure of TalentHub. */
export const PAGE_MAX_BYTES = 5 * 1024 * 1024;

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export const functions = {
  /**
   * Outside version 1: the TalentHub web app page built for the caller, shown in a card. The page holds
   * candidate data, so it goes to the card only (see CONTRACT.md, "mcp_renderPage").
   */
  mcp_renderPage: {
    args: z.object({}),
    data: z.object({
      html: z
        .string()
        .min(1)
        .refine((html) => utf8Bytes(html) <= PAGE_MAX_BYTES),
    }),
  },
  /**
   * Outside version 1: runs one api function of the TalentHub web app page as the caller, for a button of the
   * page shown by `talenthub_open_page` (see CONTRACT.md, "mcp_action"). It may also answer ACTION_FAILED.
   */
  mcp_action: {
    args: z.object({
      fn: z.string().regex(ACTION_FN_PATTERN),
      params: z.array(z.unknown()).refine((params) => paramsBytes(params) <= MAX_ACTION_PARAMS_BYTES),
      /** One id per press of a button: TalentHub runs it at most once. The read tools send none. */
      pressId: z.string().regex(PRESS_ID_PATTERN).optional(),
    }),
    data: z.object({ result: z.unknown() }).refine((data) => 'result' in data),
  },
  /** Outside version 1: what became of one press of the caller (see CONTRACT.md, "mcp_actionStatus"). Runs nothing. */
  mcp_actionStatus: {
    args: z.object({ pressId: z.string().regex(PRESS_ID_PATTERN) }),
    data: z.object({ state: z.enum(PRESS_STATES) }),
  },
} as const;

/** Functions that may answer ACTION_FAILED with the message their api function threw, or ALREADY_SENT. */
export const ACTION_FUNCTIONS: ReadonlySet<FunctionName> = new Set(['mcp_action']);

/** The longest ACTION_FAILED message accepted from TalentHub. */
export const ACTION_FAILED_MAX_CHARS = 300;

export type FunctionName = keyof typeof functions;
export type FunctionArgs<F extends FunctionName> = z.input<(typeof functions)[F]['args']>;
export type FunctionData<F extends FunctionName> = z.output<(typeof functions)[F]['data']>;

/** What every function returns: its data, or one of the error codes. */
export function envelopeSchema<D extends z.ZodType>(data: D, actionFailed = false) {
  return z.union([
    z.object({ ok: z.literal(true), data }),
    z.object({ ok: z.literal(false), error: z.object({ code: z.enum(CONTRACT_ERROR_CODES) }) }),
    // Only `mcp_action` may answer this: its message is the page's to read, a failure of any other function is not.
    ...(actionFailed
      ? [
          z.object({
            ok: z.literal(false),
            error: z.object({ code: z.literal('ACTION_FAILED'), message: z.string().max(ACTION_FAILED_MAX_CHARS) }),
          }),
          z.object({ ok: z.literal(false), error: z.object({ code: z.literal('ALREADY_SENT') }) }),
        ]
      : []),
  ]);
}
