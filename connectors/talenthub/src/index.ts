import {
  defineConnector,
  defineTool,
  HubError,
  ttlCache,
  type CardDefinition,
  type Connector,
  type Environment,
  type ToolDefinition,
} from '@sapp-mcp-hub/core';
import { appsScriptClient, type AppsScriptClient, type AppsScriptClientOptions } from '@sapp-mcp-hub/google';
import { z } from 'zod';
import {
  ACTION_FUNCTIONS,
  CONTRACT_VERSION,
  envelopeSchema,
  functions,
  JOB_ID_PATTERN,
  UNCACHED_FUNCTIONS,
  type ContractRequest,
  type FunctionData,
  type Job,
} from './contract';
import { miniApps, type Call } from './apps';
import { ACTION_TIMEOUT_MS } from '../cards/page/protocol';
import { PAGE_ACTION_TOOL, pageActionTool, withActionShim } from './page-action';
import { pageTokens, type PageTokens } from './page-token';
import { CARD_META_KEY, type CardMeta } from '../cards/jobs/meta';
import { PAGE_META_KEY, type PageMeta } from '../cards/page/meta';
import { html as jobsCardHtml } from './cards/jobs.generated';
import { html as pageCardHtml } from './cards/page.generated';

export { CONTRACT_VERSION } from './contract';
export { APP_DATA_TOOL, screenToolName, screenUri } from './apps';
export { PAGE_ACTION_TOOL } from './page-action';

export { ACTION_TIMEOUT_MS };

export interface TalentHubDependencies {
  client: AppsScriptClient;
  /** The client the page action runs on, with its longer limit; `client` when left out. */
  actionClient?: AppsScriptClient;
  /** Address of the TalentHub web app, given to the user as the place to act. */
  webUrl: string;
  /** How long one user's identical read is served from memory; 0 turns the cache off. */
  cacheMs: number;
  /** How long a caller's mini app list and a mini app's page are kept; 5 minutes when left out. */
  appsCacheMs?: number;
  /** Serves the trial page tool, which shows the TalentHub page with its candidate data in a card. Off by default. */
  pageTrial?: boolean;
  now?: () => number;
}

const DEFAULT_APPS_CACHE_MS = 5 * 60 * 1000;

/** Calls one TalentHub function and checks its answer against the contract. */
export function talentHubCaller(deps: TalentHubDependencies): Call {
  const cache = ttlCache<unknown>(deps.cacheMs, deps.now);
  return async (fn, caller, args) => {
    const key = JSON.stringify([caller, fn, args]);
    const cached = deps.cacheMs > 0 && !UNCACHED_FUNCTIONS.has(fn);
    if (cached) {
      const hit = cache.get(key);
      if (hit !== undefined) return hit as FunctionData<typeof fn>;
    }
    // The contract's own limits are checked here too, so a tool whose schema drifts from it cannot send what TalentHub refuses.
    if (!functions[fn].args.safeParse(args).success) throw new HubError('INVALID_INPUT');
    const request: ContractRequest<typeof args> = { version: CONTRACT_VERSION, caller, args };
    const answer = envelopeSchema(functions[fn].data, ACTION_FUNCTIONS.has(fn)).safeParse(await deps.client.run(fn, [request]));
    if (!answer.success) throw new HubError('UPSTREAM_FAILED');
    // TalentHub's own message is never shown: only its code, with the hub's text for it.
    if (!answer.data.ok) {
      const { error } = answer.data;
      // The one message passed on: what a page's api function threw, for the page's failure handler.
      if (error.code === 'ACTION_FAILED') throw new HubError('UPSTREAM_FAILED', error.message);
      throw new HubError(error.code);
    }
    if (cached) cache.set(key, answer.data.data);
    return answer.data.data as FunctionData<typeof fn>;
  };
}


function withLink(job: Job, webUrl: string) {
  return { ...job, link: webUrl };
}

function answer(data: Record<string, unknown>, card?: CardMeta) {
  return { text: JSON.stringify(data), data, ...(card ? { meta: { [CARD_META_KEY]: card } } : {}) };
}

/** The card shown with the job-list tools in a client that supports MCP Apps. */
export const JOBS_CARD_URI = 'ui://talenthub/jobs.html';

/** The trial card that shows the TalentHub page itself. */
export const PAGE_CARD_URI = 'ui://talenthub/page.html';

/** The trial tool: served only when the connector's page trial is on. */
export const PAGE_TOOL = 'talenthub_open_page';

const CARDS: CardDefinition[] = [
  {
    uri: JOBS_CARD_URI,
    title: 'Tin tuyển dụng TalentHub',
    description: 'Thẻ danh sách tin tuyển dụng, có nút mở TalentHub.',
    html: jobsCardHtml,
  },
  {
    uri: PAGE_CARD_URI,
    title: 'Trang TalentHub (bản thử)',
    description: 'Thẻ hiện trang TalentHub theo quyền của người hỏi, các nút bấm chạy với quyền đó.',
    html: pageCardHtml,
  },
];

interface State {
  call: Call;
  /** Runs page actions, on a client with the longer limit. */
  actionCall: Call;
  /** Mints and checks the tokens that let a page's card run actions. */
  tokens: PageTokens;
  webUrl: string;
}

function buildTools(state: () => State): ToolDefinition[] {
  return [
    defineTool({
      name: 'talenthub_list_jobs',
      title: 'Danh sách tin tuyển dụng',
      card: JOBS_CARD_URI,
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
        return answer({ jobs: data.jobs.map((job) => withLink(job, webUrl)) }, { mode: { kind: 'jobs' }, link: webUrl });
      },
    }),
    defineTool({
      name: 'talenthub_job_overview',
      title: 'Tổng quan một tin tuyển dụng',
      description:
        'Tổng quan một tin tuyển dụng: thông tin tin và số đơn ứng tuyển ở từng bước của quy trình. Không có danh sách ứng viên.',
      readOnly: true,
      inputSchema: z.object({ jobId: z.string().regex(JOB_ID_PATTERN).describe('Mã tin, ví dụ JOB-THU-BCS-01.') }).strict(),
      async handler(args, context) {
        const { call, webUrl } = state();
        const data = await call('mcp_jobOverview', context.identity.email, args);
        return answer({ job: withLink(data.job, webUrl), stages: data.stages });
      },
    }),
    defineTool({
      name: 'talenthub_overdue_jobs',
      title: 'Tin quá hạn hoặc sắp quá hạn',
      card: JOBS_CARD_URI,
      description:
        'Các tin đang mở đã quá hạn tuyển hoặc sẽ đến hạn trong số ngày nêu (mặc định 7 ngày), trong phạm vi người hỏi được xem.',
      readOnly: true,
      inputSchema: z
        .object({ withinDays: z.number().int().min(0).max(60).default(7).describe('Số ngày tính từ hôm nay.') })
        .strict(),
      async handler(args, context) {
        const { call, webUrl } = state();
        const data = await call('mcp_overdueJobs', context.identity.email, args);
        return answer(
          { jobs: data.jobs.map((job) => withLink(job, webUrl)) },
          { mode: { kind: 'overdue', withinDays: args.withinDays }, link: webUrl },
        );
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
    defineTool({
      name: PAGE_TOOL,
      title: 'Mở trang TalentHub',
      card: PAGE_CARD_URI,
      description:
        'Bản thử: mở trang TalentHub ngay trong khung chat, đúng phạm vi người hỏi được xem trên TalentHub. Các nút trên trang chạy thao tác với quyền của người hỏi. Nội dung trang không được gửi cho trợ lý.',
      readOnly: true,
      inputSchema: z.object({}).strict(),
      async handler(_args, context) {
        const { call, webUrl, tokens } = state();
        const page = await call('mcp_renderPage', context.identity.email, {});
        // The page holds candidate data: it goes to the card in `_meta` only. The model gets one line and the link.
        const meta: PageMeta = { html: withActionShim(page.html), link: webUrl, token: tokens.mint(context.identity.email) };
        return {
          text: `Đã mở trang TalentHub trong khung chat (bản thử). Địa chỉ TalentHub: ${webUrl}`,
          data: { link: webUrl },
          meta: { [PAGE_META_KEY]: meta },
        };
      },
    }),
    pageActionTool(
      (fn, caller, args) => state().actionCall(fn, caller, args),
      () => state().tokens,
    ),
  ];
}

/** The tools and cards to serve: the trial page tool and its card only when the trial is on. */
function served(all: Connector, pageTrial: boolean): Pick<Connector, 'tools' | 'cards'> {
  if (pageTrial) return { tools: all.tools, cards: all.cards };
  return {
    tools: all.tools.filter((tool) => tool.name !== PAGE_TOOL && tool.name !== PAGE_ACTION_TOOL),
    cards: all.cards?.filter((card) => card.uri !== PAGE_CARD_URI),
  };
}

const META = {
  id: 'talenthub',
  title: 'TalentHub',
  description: 'Tuyển dụng của SAPP trên TalentHub: tin tuyển dụng, tiến độ theo bước, việc chờ duyệt.',
};

/** A TalentHub connector with its dependencies given, for tests and other wiring. */
export function createTalentHubConnector(deps: TalentHubDependencies): Connector {
  const call = talentHubCaller(deps);
  const state: State = {
    call,
    actionCall: deps.actionClient ? talentHubCaller({ ...deps, client: deps.actionClient }) : call,
    tokens: pageTokens(deps.now),
    webUrl: deps.webUrl,
  };
  const extras = miniApps({ call: state.call, cacheMs: deps.appsCacheMs ?? DEFAULT_APPS_CACHE_MS, now: deps.now });
  const all = defineConnector({ ...META, cards: CARDS, tools: buildTools(() => state), extras });
  return { ...all, ...served(all, deps.pageTrial === true) };
}

// An empty variable counts as not set, so a blank line in .env takes the default instead of 0.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), schema);

const settingsSchema = z.object({
  TALENTHUB_DEPLOYMENT_ID: z.string().trim().min(1),
  TALENTHUB_WEB_URL: z.string().trim().pipe(z.url({ protocol: /^https?$/ })),
  GOOGLE_OAUTH_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().trim().min(1),
  GOOGLE_OAUTH_REFRESH_TOKEN: z.string().trim().min(1),
  TALENTHUB_DEV_MODE: optional(z.enum(['true', 'false']).default('false')),
  TALENTHUB_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(120_000).default(30_000)),
  TALENTHUB_CACHE_SECONDS: optional(z.coerce.number().int().min(0).max(600).default(30)),
  TALENTHUB_APPS_CACHE_SECONDS: optional(z.coerce.number().int().min(10).max(3600).default(300)),
  TALENTHUB_PAGE_TRIAL: optional(z.enum(['true', 'false']).default('false')),
});

export type TalentHubSettings = z.output<typeof settingsSchema>;

/** Reads the connector's settings. The message names the variables only, never their values. */
export function readTalentHubSettings(env: Environment): TalentHubSettings {
  const parsed = settingsSchema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(`missing or invalid: ${names.join(', ')}`);
  }
  return parsed.data;
}

/**
 * A TalentHub connector that reads its settings when the hub starts. Each one keeps its own state;
 * `makeClient` is replaced only in tests.
 */
export function configurableTalentHubConnector(
  makeClient: (options: AppsScriptClientOptions) => AppsScriptClient = appsScriptClient,
): Connector {
  let configured: { call: Call; actionCall: Call; tokens: PageTokens; webUrl: string; extras: NonNullable<Connector['extras']> } | undefined;
  let pageTrial = false;
  const all = defineConnector({
    ...META,
    cards: CARDS,
    tools: buildTools(() => {
      if (!configured) throw new HubError('UPSTREAM_FAILED');
      return configured;
    }),
    async extras(request) {
      // Not configured: no mini apps, and the fixed tools say TalentHub is unavailable.
      return configured ? configured.extras(request) : { tools: [], cards: [] };
    },
  });
  return {
    id: all.id,
    title: all.title,
    description: all.description,
    extras: all.extras,
    // Read on every request, after configure: the trial tool and its card appear only when the setting turns them on.
    get tools() {
      return served(all, pageTrial).tools;
    },
    get cards() {
      return served(all, pageTrial).cards;
    },
    configure(env) {
      configured = undefined;
      pageTrial = false;
      const settings = readTalentHubSettings(env);
      const clientOptions = {
        deploymentId: settings.TALENTHUB_DEPLOYMENT_ID,
        clientId: settings.GOOGLE_OAUTH_CLIENT_ID,
        clientSecret: settings.GOOGLE_OAUTH_CLIENT_SECRET,
        refreshToken: settings.GOOGLE_OAUTH_REFRESH_TOKEN,
        devMode: settings.TALENTHUB_DEV_MODE === 'true',
        timeoutMs: settings.TALENTHUB_TIMEOUT_MS,
      };
      const client = makeClient(clientOptions);
      const call = talentHubCaller({ client, webUrl: settings.TALENTHUB_WEB_URL, cacheMs: settings.TALENTHUB_CACHE_SECONDS * 1000 });
      // Page actions get their own client: the longest wait, so an action still running in TalentHub is not abandoned.
      const actionClient = makeClient({ ...clientOptions, timeoutMs: ACTION_TIMEOUT_MS });
      const actionCall = talentHubCaller({ client: actionClient, webUrl: settings.TALENTHUB_WEB_URL, cacheMs: 0 });
      configured = {
        call,
        actionCall,
        // A new key at every configure: tokens of an earlier configuration stop working.
        tokens: pageTokens(),
        webUrl: settings.TALENTHUB_WEB_URL,
        extras: miniApps({ call, cacheMs: settings.TALENTHUB_APPS_CACHE_SECONDS * 1000 }),
      };
      pageTrial = settings.TALENTHUB_PAGE_TRIAL === 'true';
    },
  };
}

/** The registered connector: configured from the environment when the hub starts. */
export const talenthubConnector: Connector = configurableTalentHubConnector();
