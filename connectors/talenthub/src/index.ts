import {
  defineConnector,
  defineTool,
  HubError,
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
  type ContractRequest,
  type FunctionArgs,
  type FunctionData,
  type FunctionName,
} from './contract';
import { ACTION_TIMEOUT_MS } from '../cards/page/protocol';
import { PAGE_ACTION_STATUS_TOOL, PAGE_ACTION_TOOL, pageActionStatusTool, pageActionTool, withActionShim } from './page-action';
import { pageTokens, type PageTokens } from './page-token';
import { JOBS_TOOL, jobsTool, REPORT_TOOL, reportTool } from './read-tools';
import { PAGE_META_KEY, type PageMeta } from '../cards/page/meta';
import { html as pageCardHtml } from './cards/page.generated';

export { CONTRACT_VERSION } from './contract';
export { PAGE_ACTION_STATUS_TOOL, PAGE_ACTION_TOOL } from './page-action';
export { JOBS_TOOL, REPORT_TOOL } from './read-tools';

export { ACTION_TIMEOUT_MS };

export interface TalentHubDependencies {
  client: AppsScriptClient;
  /** The client the page action runs on, with its longer limit; `client` when left out. */
  actionClient?: AppsScriptClient;
  /** Address of the TalentHub web app, given to the user as the place to act. */
  webUrl: string;
  /** `TALENTHUB_PAGE_TRIAL`: serves the tools, the page with its candidate data included. Off by default. */
  pageTrial?: boolean;
  now?: () => number;
}

/** Calls one TalentHub function as `caller`. */
export type Call = <F extends FunctionName>(fn: F, caller: string, args: FunctionArgs<F>) => Promise<FunctionData<F>>;

/** Calls one TalentHub function and checks its answer against the contract. Nothing is kept: every call asks TalentHub. */
export function talentHubCaller(deps: Pick<TalentHubDependencies, 'client'>): Call {
  return async (fn, caller, args) => {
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
      // This press reached TalentHub before: what became of it is not known here.
      if (error.code === 'ALREADY_SENT') throw new HubError('UPSTREAM_FAILED');
      throw new HubError(error.code);
    }
    return answer.data.data as FunctionData<typeof fn>;
  };
}

/** The card that shows the TalentHub page itself. */
export const PAGE_CARD_URI = 'ui://talenthub/page.html';

/** The page tool: served only when `TALENTHUB_PAGE_TRIAL` is on. */
export const PAGE_TOOL = 'talenthub_open_page';

const CARDS: CardDefinition[] = [
  {
    uri: PAGE_CARD_URI,
    title: 'Trang TalentHub',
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

function buildTools(state: () => State, now: () => number = Date.now): ToolDefinition[] {
  return [
    // The assistant's read tools run on the action client: the report may take long, and both go through mcp_action.
    jobsTool(() => state().actionCall, now),
    reportTool(() => state().actionCall),
    defineTool({
      name: PAGE_TOOL,
      title: 'Mở trang TalentHub',
      card: PAGE_CARD_URI,
      description:
        'Mở trang TalentHub ngay trong khung chat, đúng phạm vi người hỏi được xem trên TalentHub. Các nút trên trang chạy thao tác với quyền của người hỏi. Nội dung trang không được gửi cho trợ lý.',
      readOnly: true,
      inputSchema: z.object({}).strict(),
      async handler(_args, context) {
        const { call, webUrl, tokens } = state();
        const page = await call('mcp_renderPage', context.identity.email, {});
        // The page holds candidate data: it goes to the card in `_meta` only. The model gets one line and the link.
        const meta: PageMeta = { html: withActionShim(page.html), link: webUrl, token: tokens.mint(context.identity.email) };
        return {
          text: `Đã mở trang TalentHub trong khung chat. Địa chỉ TalentHub: ${webUrl}`,
          data: { link: webUrl },
          meta: { [PAGE_META_KEY]: meta },
        };
      },
    }),
    pageActionTool(
      (fn, caller, args) => state().actionCall(fn, caller, args),
      () => state().tokens,
    ),
    pageActionStatusTool(
      (fn, caller, args) => state().call(fn, caller, args),
      () => state().tokens,
    ),
  ];
}

/** Every tool runs on mcp_renderPage, mcp_action or mcp_actionStatus: all are served only with `TALENTHUB_PAGE_TRIAL` on. */
const TRIAL_TOOLS = new Set([JOBS_TOOL, REPORT_TOOL, PAGE_TOOL, PAGE_ACTION_TOOL, PAGE_ACTION_STATUS_TOOL]);

/** The tools and cards to serve: the tools and the page card only when the trial is on. */
function served(all: Connector, pageTrial: boolean): Pick<Connector, 'tools' | 'cards'> {
  if (pageTrial) return { tools: all.tools, cards: all.cards };
  return {
    tools: all.tools.filter((tool) => !TRIAL_TOOLS.has(tool.name)),
    cards: all.cards?.filter((card) => card.uri !== PAGE_CARD_URI),
  };
}

const META = {
  id: 'talenthub',
  title: 'TalentHub',
  description: 'Tuyển dụng của SAPP trên TalentHub: tin tuyển dụng và báo cáo theo quyền người hỏi, mở trang TalentHub và bấm thao tác ngay trên trang.',
};

/** A TalentHub connector with its dependencies given, for tests and other wiring. */
export function createTalentHubConnector(deps: TalentHubDependencies): Connector {
  const call = talentHubCaller(deps);
  const state: State = {
    call,
    actionCall: deps.actionClient ? talentHubCaller({ client: deps.actionClient }) : call,
    tokens: pageTokens(deps.now),
    webUrl: deps.webUrl,
  };
  const all = defineConnector({ ...META, cards: CARDS, tools: buildTools(() => state, deps.now) });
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
  let configured: State | undefined;
  let pageTrial = false;
  const all = defineConnector({
    ...META,
    cards: CARDS,
    tools: buildTools(() => {
      if (!configured) throw new HubError('UPSTREAM_FAILED');
      return configured;
    }),
  });
  return {
    id: all.id,
    title: all.title,
    description: all.description,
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
      const call = talentHubCaller({ client });
      // Page actions get their own client: the longest wait, so an action still running in TalentHub is not abandoned.
      const actionClient = makeClient({ ...clientOptions, timeoutMs: ACTION_TIMEOUT_MS });
      const actionCall = talentHubCaller({ client: actionClient });
      configured = {
        call,
        actionCall,
        // A new key at every configure: tokens of an earlier configuration stop working.
        tokens: pageTokens(),
        webUrl: settings.TALENTHUB_WEB_URL,
      };
      pageTrial = settings.TALENTHUB_PAGE_TRIAL === 'true';
    },
  };
}

/** The registered connector: configured from the environment when the hub starts. */
export const talenthubConnector: Connector = configurableTalentHubConnector();
