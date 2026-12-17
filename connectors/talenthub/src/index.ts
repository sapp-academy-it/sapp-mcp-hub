import {
  defineConnector,
  defineTool,
  HubError,
  ttlCache,
  type Connector,
  type Environment,
  type ToolDefinition,
} from '@sapp-mcp-hub/core';
import { appsScriptClient, type AppsScriptClient } from '@sapp-mcp-hub/google';
import { z } from 'zod';
import {
  CONTRACT_VERSION,
  envelopeSchema,
  functions,
  type ContractRequest,
  type FunctionArgs,
  type FunctionData,
  type FunctionName,
  type Job,
} from './contract';

export { CONTRACT_VERSION } from './contract';

export interface TalentHubDependencies {
  client: AppsScriptClient;
  /** Address of the TalentHub web app, given to the user as the place to act. */
  webUrl: string;
  /** How long one user's identical read is served from memory; 0 turns the cache off. */
  cacheMs: number;
  now?: () => number;
}

type Call = <F extends FunctionName>(fn: F, caller: string, args: FunctionArgs<F>) => Promise<FunctionData<F>>;

/** Calls one TalentHub function and checks its answer against the contract. */
export function talentHubCaller(deps: TalentHubDependencies): Call {
  const cache = ttlCache<unknown>(deps.cacheMs, deps.now);
  return async (fn, caller, args) => {
    const key = JSON.stringify([caller, fn, args]);
    if (deps.cacheMs > 0) {
      const hit = cache.get(key);
      if (hit !== undefined) return hit as FunctionData<typeof fn>;
    }
    const request: ContractRequest<typeof args> = { version: CONTRACT_VERSION, caller, args };
    const answer = envelopeSchema(functions[fn].data).safeParse(await deps.client.run(fn, [request]));
    if (!answer.success) throw new HubError('UPSTREAM_FAILED');
    // TalentHub's own message is never shown: only its code, with the hub's text for it.
    if (!answer.data.ok) throw new HubError(answer.data.error.code);
    if (deps.cacheMs > 0) cache.set(key, answer.data.data);
    return answer.data.data as FunctionData<typeof fn>;
  };
}

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

function withLink(job: Job, webUrl: string) {
  return { ...job, link: webUrl };
}

function answer(data: Record<string, unknown>) {
  return { text: JSON.stringify(data), data };
}

function buildTools(state: () => { call: Call; webUrl: string }): ToolDefinition[] {
  return [
    defineTool({
      name: 'talenthub_list_jobs',
      title: 'Danh sách tin tuyển dụng',
      description:
        'Liệt kê các tin tuyển dụng trên TalentHub mà người hỏi được xem: mã tin, vị trí, khối, cấp bậc, số lượng, trạng thái, ngày mở, hạn tuyển, số ngày còn lại. Lọc theo trạng thái hoặc khối nếu người hỏi nêu.',
      readOnly: true,
      inputSchema: z
        .object({
          status: z.string().trim().min(1).max(40).optional().describe('Trạng thái tin, đúng như TalentHub ghi.'),
          division: z.string().trim().min(1).max(80).optional().describe('Khối của tin.'),
        })
        .strict(),
      async handler(args, context) {
        const { call, webUrl } = state();
        const data = await call('mcp_listJobs', context.identity.email, args);
        return answer({ jobs: data.jobs.map((job) => withLink(job, webUrl)) });
      },
    }),
    defineTool({
      name: 'talenthub_job_overview',
      title: 'Tổng quan một tin tuyển dụng',
      description:
        'Tổng quan một tin tuyển dụng: thông tin tin và số đơn ứng tuyển ở từng bước của quy trình. Không có danh sách ứng viên.',
      readOnly: true,
      inputSchema: z.object({ jobId: z.string().regex(JOB_ID).describe('Mã tin, ví dụ JOB-THU-BCS-01.') }).strict(),
      async handler(args, context) {
        const { call, webUrl } = state();
        const data = await call('mcp_jobOverview', context.identity.email, args);
        return answer({ job: withLink(data.job, webUrl), stages: data.stages });
      },
    }),
    defineTool({
      name: 'talenthub_overdue_jobs',
      title: 'Tin quá hạn hoặc sắp quá hạn',
      description:
        'Các tin đang mở đã quá hạn tuyển hoặc sẽ đến hạn trong số ngày nêu (mặc định 7 ngày), trong phạm vi người hỏi được xem.',
      readOnly: true,
      inputSchema: z
        .object({ withinDays: z.number().int().min(0).max(60).default(7).describe('Số ngày tính từ hôm nay.') })
        .strict(),
      async handler(args, context) {
        const { call, webUrl } = state();
        const data = await call('mcp_overdueJobs', context.identity.email, args);
        return answer({ jobs: data.jobs.map((job) => withLink(job, webUrl)) });
      },
    }),
    defineTool({
      name: 'talenthub_pending_approvals',
      title: 'Việc đang chờ tôi duyệt',
      description: 'Các mục trong Trung tâm duyệt của TalentHub đang chờ chính người hỏi duyệt.',
      readOnly: true,
      inputSchema: z.object({}).strict(),
      async handler(_args, context) {
        const { call, webUrl } = state();
        const data = await call('mcp_pendingApprovals', context.identity.email, {});
        return answer({ items: data.items, link: webUrl });
      },
    }),
  ];
}

const META = {
  id: 'talenthub',
  title: 'TalentHub',
  description: 'Tuyển dụng của SAPP trên TalentHub: tin tuyển dụng, tiến độ theo bước, việc chờ duyệt.',
};

/** A TalentHub connector with its dependencies given, for tests and other wiring. */
export function createTalentHubConnector(deps: TalentHubDependencies): Connector {
  const state = { call: talentHubCaller(deps), webUrl: deps.webUrl };
  return defineConnector({ ...META, tools: buildTools(() => state) });
}

const settingsSchema = z.object({
  TALENTHUB_DEPLOYMENT_ID: z.string().trim().min(1),
  TALENTHUB_WEB_URL: z.url({ protocol: /^https?$/ }),
  GOOGLE_OAUTH_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().trim().min(1),
  GOOGLE_OAUTH_REFRESH_TOKEN: z.string().trim().min(1),
  TALENTHUB_DEV_MODE: z.enum(['true', 'false']).default('false'),
  TALENTHUB_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  TALENTHUB_CACHE_SECONDS: z.coerce.number().int().min(0).max(600).default(30),
});

/** Reads the connector's settings. The message names the variables only, never their values. */
export function readTalentHubSettings(env: Environment) {
  const parsed = settingsSchema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(`missing or invalid: ${names.join(', ')}`);
  }
  return parsed.data;
}

let configured: { call: Call; webUrl: string } | undefined;

/** The registered connector: configured from the environment when the hub starts. */
export const talenthubConnector: Connector = {
  ...defineConnector({
    ...META,
    tools: buildTools(() => {
      if (!configured) throw new HubError('UPSTREAM_FAILED');
      return configured;
    }),
  }),
  configure(env) {
    const settings = readTalentHubSettings(env);
    const client = appsScriptClient({
      deploymentId: settings.TALENTHUB_DEPLOYMENT_ID,
      clientId: settings.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: settings.GOOGLE_OAUTH_CLIENT_SECRET,
      refreshToken: settings.GOOGLE_OAUTH_REFRESH_TOKEN,
      devMode: settings.TALENTHUB_DEV_MODE === 'true',
      timeoutMs: settings.TALENTHUB_TIMEOUT_MS,
    });
    configured = {
      call: talentHubCaller({ client, webUrl: settings.TALENTHUB_WEB_URL, cacheMs: settings.TALENTHUB_CACHE_SECONDS * 1000 }),
      webUrl: settings.TALENTHUB_WEB_URL,
    };
  },
};
