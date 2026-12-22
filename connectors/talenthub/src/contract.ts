import { z } from 'zod';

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
} as const;

/** Functions whose answers are never kept in the hub's cache. */
export const UNCACHED_FUNCTIONS: ReadonlySet<FunctionName> = new Set(['mcp_renderPage']);

export type FunctionName = keyof typeof functions;
export type FunctionArgs<F extends FunctionName> = z.input<(typeof functions)[F]['args']>;
export type FunctionData<F extends FunctionName> = z.output<(typeof functions)[F]['data']>;

/** What every function returns: its data, or one of the error codes. */
export function envelopeSchema<D extends z.ZodType>(data: D) {
  return z.union([
    z.object({ ok: z.literal(true), data }),
    z.object({ ok: z.literal(false), error: z.object({ code: z.enum(CONTRACT_ERROR_CODES) }) }),
  ]);
}
