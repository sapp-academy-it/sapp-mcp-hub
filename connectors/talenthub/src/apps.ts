// TalentHub mini apps: one per TalentHub screen. TalentHub says which screens a caller may use and serves each
// screen's page; the hub lists them per caller, serves the pages with its bridge added, and passes the pages' data
// calls on as the caller. TalentHub checks the caller's role on every one of them.
import {
  defineTool,
  HubError,
  type CardDefinition,
  type ConnectorExtras,
  type ExtrasRequest,
  type ToolDefinition,
} from '@sapp-mcp-hub/core';
import { z } from 'zod';
import { APP_ACTION_PATTERN, APP_ID_PATTERN, MAX_APP_PARAMS_CHARS, type FunctionArgs, type FunctionData, type FunctionName } from './contract';
import { html as bridgeScript } from './cards/app-bridge.generated';

export type Call = <F extends FunctionName>(fn: F, caller: string, args: FunctionArgs<F>) => Promise<FunctionData<F>>;

export interface MiniApp {
  id: string;
  title: string;
  description: string;
}

/** At most this many screens per caller; TalentHub has about ten. */
export const MAX_APPS = 50;
export const MAX_TITLE_CHARS = 80;
export const MAX_DESCRIPTION_CHARS = 500;
/** A page larger than this is refused: a screen's page is a few tens of kilobytes. */
export const MAX_PAGE_BYTES = 1_000_000;
/** How many callers' screen lists are kept at once. */
const MAX_CACHED_CALLERS = 5_000;
/** After a failed load, how long a key waits before TalentHub is asked again, so a TalentHub that is down or lacks the functions does not slow every request. */
export const RETRY_AFTER_FAILURE_MS = 30_000;

/** The tool a page calls for its data; only pages may call it, the assistant does not see it. */
export const APP_DATA_TOOL = 'talenthub_mini_app_data';
const SCREEN_TOOL_PREFIX = 'talenthub_screen_';
const SCREEN_TOOL_PATTERN = /^talenthub_screen_[a-z0-9_]+$/;
const SCREEN_URI_PATTERN = /^ui:\/\/talenthub\/screen-[a-z0-9-]+\.html$/;

/** The tool that opens a screen. Ids hold no "_", so two ids never give the same name. */
export const screenToolName = (id: string) => `${SCREEN_TOOL_PREFIX}${id.replace(/-/g, '_')}`;
export const screenUri = (id: string) => `ui://talenthub/screen-${id}.html`;

export const NO_ACCESS_MESSAGE = 'Bạn không có quyền mở màn này, hoặc màn đã bị gỡ khỏi TalentHub.';
export const UNAVAILABLE_MESSAGE = 'TalentHub đang không phản hồi, vui lòng thử lại sau ít phút.';
export const BUSY_MESSAGE = 'Hệ thống đang bận, vui lòng thử lại sau ít phút.';

const entrySchema = z.object({
  id: z.string().regex(APP_ID_PATTERN),
  title: z.string().trim().min(1),
  description: z.string().optional(),
});

/** The usable screens of TalentHub's answer: a bad or repeated entry is dropped, the rest kept, the count capped. */
export function readCatalog(entries: readonly unknown[]): MiniApp[] {
  const apps: MiniApp[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const parsed = entrySchema.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    apps.push({
      id: parsed.data.id,
      title: parsed.data.title.slice(0, MAX_TITLE_CHARS),
      description: (parsed.data.description ?? '').trim().slice(0, MAX_DESCRIPTION_CHARS),
    });
    if (apps.length === MAX_APPS) break;
  }
  return apps;
}

/** JSON that is safe inside a <script> element: "<" never appears, so neither does "</script". */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * The page as the host gets it: TalentHub's page with the hub's bridge added at the start of <head>, so
 * `window.sappHub` exists before the page's own scripts run. A `<meta charset>` that opens the head stays first, so
 * a browser still finds it in the page's first bytes. Throws UPSTREAM_FAILED for a page that is empty, not HTML or
 * too large.
 */
export function preparePage(html: string, app: MiniApp): string {
  if (new TextEncoder().encode(html).length > MAX_PAGE_BYTES || !html.trim().startsWith('<')) {
    throw new HubError('UPSTREAM_FAILED');
  }
  return insertAtHead(html, `<script>window.__SAPP_HUB_APP__=${scriptJson({ app: app.id, dataTool: APP_DATA_TOOL })};</script>${bridgeScript}`);
}

/**
 * The page with `snippet` at the start of <head>, so it runs before the page's own scripts. A `<meta charset>` that
 * opens the head stays first, so a browser still finds it in the page's first bytes. With no <head>, the snippet goes
 * after the doctype, or at the very start.
 */
export function insertAtHead(html: string, snippet: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) {
    let at = head.index + head[0].length;
    const charset = /^\s*<meta\s[^>]*charset[^>]*>/i.exec(html.slice(at));
    if (charset) at += charset[0].length;
    return html.slice(0, at) + snippet + html.slice(at);
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + snippet + html.slice(doctype[0].length);
  return snippet + html;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A page of the hub's own that says one thing, shown in place of a screen that cannot be shown. */
export function messagePage(message: string): string {
  return (
    '<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>TalentHub</title>' +
    '<style>body{font-family:system-ui,sans-serif;margin:0;padding:24px;color:#334155}' +
    'p{margin:0;padding:16px;border-radius:8px;background:#f1f5f9}</style></head>' +
    `<body><p role="status">${escapeHtml(message)}</p></body></html>`
  );
}

/**
 * Whether a failed load says the outside system is down, so the key waits before the next try. A refusal that
 * depends on who asked (NO_PERMISSION), or a busy hub (OVERLOADED), does not hold anyone back.
 */
function holdsRetries(err: unknown): boolean {
  return !(err instanceof HubError) || err.code === 'UPSTREAM_FAILED';
}

/**
 * A cache whose entries live `ttlMs`; when a reload fails, the last good value is served instead. Concurrent
 * reads of one key share one load. A failure is never stored as a value: a failure of the outside system only
 * holds the key's next load back for `retryMs`, during which the last good value is served, or the read fails at once.
 */
export function staleCache<T>(
  ttlMs: number,
  now: () => number = Date.now,
  maxEntries = MAX_CACHED_CALLERS,
  retryMs = RETRY_AFTER_FAILURE_MS,
) {
  const entries = new Map<string, { value: T; at: number }>();
  const loading = new Map<string, Promise<T>>();
  const failedAt = new Map<string, number>();
  return {
    /**
     * `loadKey` names who may share one load (by default the key): a load whose failure depends on who asks is
     * shared only between reads of the same asker, while its value is still kept under `key` for everyone.
     */
    async get(key: string, load: () => Promise<T>, loadKey: string = key): Promise<T> {
      const entry = entries.get(key);
      if (entry && now() - entry.at < ttlMs) return entry.value;
      const failed = failedAt.get(key);
      if (failed !== undefined && now() - failed < retryMs) {
        if (entry) return entry.value;
        throw new HubError('UPSTREAM_FAILED');
      }
      let pending = loading.get(loadKey);
      if (!pending) {
        pending = load()
          .then((value) => {
            entries.delete(key);
            entries.set(key, { value, at: now() });
            // The oldest entry goes first: Map keeps insertion order.
            if (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
            failedAt.delete(key);
            return value;
          })
          .catch((err: unknown) => {
            if (!holdsRetries(err)) throw err;
            failedAt.set(key, now());
            if (failedAt.size > maxEntries) failedAt.delete(failedAt.keys().next().value as string);
            throw err;
          })
          .finally(() => loading.delete(loadKey));
        loading.set(loadKey, pending);
      }
      try {
        return await pending;
      } catch (err) {
        if (entry) return entry.value;
        throw err;
      }
    },
  };
}

export interface MiniAppDependencies {
  call: Call;
  /** How long a caller's screen list and a screen's page are kept before TalentHub is asked again. */
  cacheMs: number;
  now?: () => number;
}

function answer(data: Record<string, unknown>) {
  return { text: JSON.stringify(data), data };
}

type Refusal = 'NO_PERMISSION' | 'UPSTREAM_FAILED' | 'OVERLOADED';

function refusingTool(name: string, code: Refusal): ToolDefinition {
  return defineTool({
    name,
    description: 'Không dùng được.',
    // Any arguments: the caller gets the refusal, not an argument error.
    inputSchema: z.object({}).loose(),
    async handler() {
      throw new HubError(code);
    },
  });
}

/** The connector's extras: the caller's screens as tools and pages, and the data tool their pages call. */
export function miniApps(deps: MiniAppDependencies): (request: ExtrasRequest) => Promise<ConnectorExtras> {
  const catalogs = staleCache<MiniApp[]>(deps.cacheMs, deps.now);
  const pages = staleCache<string>(deps.cacheMs, deps.now);

  /** The caller's screens, or why there is no answer and no earlier one. */
  async function catalogFor(request: ExtrasRequest): Promise<MiniApp[] | Exclude<Refusal, 'NO_PERMISSION'>> {
    const email = request.identity.email;
    try {
      return await catalogs.get(email, async () => {
        try {
          return readCatalog((await request.limit(() => deps.call('mcp_listMiniApps', email, {}))).apps);
        } catch (err) {
          // A caller with no role has no screens: that is an answer, kept like any other.
          if (err instanceof HubError && err.code === 'NO_PERMISSION') return [];
          throw err;
        }
      });
    } catch (err) {
      return err instanceof HubError && err.code === 'OVERLOADED' ? 'OVERLOADED' : 'UPSTREAM_FAILED';
    }
  }

  function page(app: MiniApp, request: ExtrasRequest): () => Promise<string> {
    const email = request.identity.email;
    return async () => {
      try {
        // The page is the same for every caller, so it is kept per screen. It is fetched as the caller who opens it,
        // so a load is shared only between that caller's reads: another caller's refusal never reaches them.
        return await pages.get(
          app.id,
          async () => preparePage((await request.limit(() => deps.call('mcp_miniAppPage', email, { appId: app.id }))).html, app),
          JSON.stringify([app.id, email]),
        );
      } catch (err) {
        // NOT_FOUND: TalentHub no longer has the screen.
        if (err instanceof HubError && (err.code === 'NO_PERMISSION' || err.code === 'NOT_FOUND')) {
          return messagePage(NO_ACCESS_MESSAGE);
        }
        if (err instanceof HubError && err.code === 'OVERLOADED') return messagePage(BUSY_MESSAGE);
        return messagePage(UNAVAILABLE_MESSAGE);
      }
    };
  }

  function screenTool(app: MiniApp): ToolDefinition {
    return defineTool({
      name: screenToolName(app.id),
      title: app.title,
      description: `Mở màn "${app.title}" của TalentHub dưới dạng mini app.${app.description ? ` ${app.description}` : ''}`,
      readOnly: true,
      card: screenUri(app.id),
      inputSchema: z.object({}).strict(),
      async handler(_args, context) {
        return answer(await deps.call('mcp_miniAppData', context.identity.email, { appId: app.id, action: 'load', params: {} }));
      },
    });
  }

  function dataTool(allowed: ReadonlySet<string>): ToolDefinition {
    return defineTool({
      name: APP_DATA_TOOL,
      title: 'Dữ liệu mini app TalentHub',
      description: 'Dùng bởi các mini app TalentHub để lấy dữ liệu của màn đang mở.',
      readOnly: true,
      visibility: ['app'],
      inputSchema: z
        .object({
          app: z.string().regex(APP_ID_PATTERN),
          action: z.string().regex(APP_ACTION_PATTERN),
          params: z.record(z.string(), z.unknown()).default({}),
        })
        .strict(),
      async handler(args, context) {
        // A screen outside the caller's list is refused here, before TalentHub is asked.
        if (!allowed.has(args.app)) throw new HubError('NO_PERMISSION');
        if (JSON.stringify(args.params).length > MAX_APP_PARAMS_CHARS) throw new HubError('INVALID_INPUT');
        return answer(
          await deps.call('mcp_miniAppData', context.identity.email, { appId: args.app, action: args.action, params: args.params }),
        );
      },
    });
  }

  return async (request) => {
    const found = await catalogFor(request);
    const list = Array.isArray(found) ? found : [];
    const tools: ToolDefinition[] = [];
    const cards: CardDefinition[] = [];
    for (const app of list) {
      cards.push({ uri: screenUri(app.id), title: app.title, description: app.description || undefined, html: page(app, request) });
      tools.push(screenTool(app));
    }
    if (list.length > 0) tools.push(dataTool(new Set(list.map((app) => app.id))));

    // A screen the request names but the caller does not have answers in plain words instead of "not found".
    const offered = new Set(tools.map((tool) => tool.name));
    const refusal: Refusal = Array.isArray(found) ? 'NO_PERMISSION' : found;
    const missingPage = refusal === 'NO_PERMISSION' ? NO_ACCESS_MESSAGE : refusal === 'OVERLOADED' ? BUSY_MESSAGE : UNAVAILABLE_MESSAGE;
    for (const name of new Set(request.calledTools)) {
      if ((SCREEN_TOOL_PATTERN.test(name) || name === APP_DATA_TOOL) && !offered.has(name)) tools.push(refusingTool(name, refusal));
    }
    const served = new Set(cards.map((card) => card.uri));
    for (const uri of new Set(request.readResources)) {
      if (SCREEN_URI_PATTERN.test(uri) && !served.has(uri)) {
        cards.push({ uri, title: 'TalentHub', html: messagePage(missingPage) });
      }
    }
    return { tools, cards };
  };
}
