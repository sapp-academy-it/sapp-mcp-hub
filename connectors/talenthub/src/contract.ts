import { z } from 'zod';
import { ACTION_FN_PATTERN, MAX_ACTION_PARAMS_CHARS, paramsChars } from '../cards/page/protocol';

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

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Job ids as TalentHub writes them, like JOB-THU-BCS-01. */
export const JOB_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

/** A screen's id, like "overview": it becomes part of a tool name and a page address, so it is kept plain. */
export const APP_ID_PATTERN = /^[a-z][a-z0-9-]{0,30}$/;
/** A screen's data action, like "load" or "byDivision". */
export const APP_ACTION_PATTERN = /^[a-z][A-Za-z0-9_-]{0,39}$/;
/** The largest parameters a page may send with one action, as JSON text. */
export const MAX_APP_PARAMS_CHARS = 10_000;

export const jobSchema = z.object({
  jobId: z.string().min(1),
  title: z.string(),
  division: z.string(),
  level: z.string(),
  headcount: z.number().int().nonnegative(),
  status: z.string(),
  openedOn: date.nullable(),
  dueOn: date.nullable(),
  daysLeft: z.number().int().nullable(),
});
export type Job = z.infer<typeof jobSchema>;

/** The largest page `mcp_renderPage` may return; a larger one counts as a failure of TalentHub. */
export const PAGE_MAX_BYTES = 5 * 1024 * 1024;

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export const functions = {
  mcp_listJobs: {
    args: z.object({ status: z.string().min(1).max(40).optional(), division: z.string().min(1).max(80).optional() }),
    data: z.object({ jobs: z.array(jobSchema) }),
  },
  mcp_jobOverview: {
    args: z.object({ jobId: z.string().regex(JOB_ID_PATTERN) }),
    data: z.object({
      job: jobSchema,
      stages: z.array(z.object({ stage: z.string(), applications: z.number().int().nonnegative() })),
    }),
  },
  mcp_overdueJobs: {
    args: z.object({ withinDays: z.number().int().min(0).max(60) }),
    data: z.object({ jobs: z.array(jobSchema) }),
  },
  mcp_pendingApprovals: {
    args: z.object({}),
    data: z.object({
      items: z.array(
        z.object({
          approvalId: z.string().min(1),
          kind: z.string(),
          jobId: z.string().nullable(),
          title: z.string(),
          createdAt: z.iso.datetime({ offset: true }),
        }),
      ),
    }),
  },
  /** The screens the caller may use as mini apps. Entries are checked one by one by the hub (see apps.ts). */
  mcp_listMiniApps: {
    args: z.object({}),
    data: z.object({ apps: z.array(z.unknown()) }),
  },
  /** The page of one screen: one self-contained HTML document, the same for every caller, holding no data. */
  mcp_miniAppPage: {
    args: z.object({ appId: z.string().regex(APP_ID_PATTERN) }),
    data: z.object({ html: z.string() }),
  },
  /** One data action of one screen, within the caller's rights. "load" is the action a screen opens with. */
  mcp_miniAppData: {
    args: z.object({
      appId: z.string().regex(APP_ID_PATTERN),
      action: z.string().regex(APP_ACTION_PATTERN),
      params: z.record(z.string(), z.unknown()).refine((p) => JSON.stringify(p).length <= MAX_APP_PARAMS_CHARS),
    }),
    data: z.record(z.string(), z.unknown()),
  },
  /**
   * Trial, outside version 1: the TalentHub web app page built for the caller, shown in a card. The page holds
   * candidate data, so it goes to the card only (see CONTRACT.md, "Trial: mcp_renderPage").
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
   * Trial, outside version 1: runs one api function of the TalentHub web app page as the caller, for a button of the
   * page shown by `talenthub_open_page` (see CONTRACT.md, "Trial: mcp_action"). It may also answer ACTION_FAILED.
   */
  mcp_action: {
    args: z.object({
      fn: z.string().regex(ACTION_FN_PATTERN),
      params: z.array(z.unknown()).refine((params) => paramsChars(params) <= MAX_ACTION_PARAMS_CHARS),
    }),
    data: z.object({ result: z.unknown() }).refine((data) => 'result' in data),
  },
} as const;

/** Functions that may answer ACTION_FAILED with the message their api function threw. */
export const ACTION_FUNCTIONS: ReadonlySet<FunctionName> = new Set(['mcp_action']);

/** The longest ACTION_FAILED message accepted from TalentHub. */
export const ACTION_FAILED_MAX_CHARS = 300;

/**
 * Functions whose answers are never kept in the hub's read cache. The mini app list and page have their own cache
 * (apps.ts), and a mini app data call must be refused as soon as TalentHub removes the caller's role.
 */
export const UNCACHED_FUNCTIONS: ReadonlySet<FunctionName> = new Set([
  'mcp_renderPage',
  'mcp_listMiniApps',
  'mcp_miniAppPage',
  'mcp_miniAppData',
  'mcp_action',
]);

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
        ]
      : []),
  ]);
}
