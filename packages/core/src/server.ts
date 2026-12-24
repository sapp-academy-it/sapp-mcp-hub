import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { AuditLog } from './audit';
import { acceptExtras, type CardDefinition, type Connector, type ConnectorExtras, type ToolDefinition } from './connector';
import { describeError, HubError } from './errors';
import type { Identity } from './identity';
import type { Limiter } from './limits';

export interface ServerDependencies {
  audit: AuditLog;
  limiter: Limiter;
  version: string;
}

type RequestId = string | number;

/**
 * Runs one tool call: under the concurrency cap, with exactly one audit line, and with
 * unexpected errors reduced to a generic message.
 */
export async function runTool(
  connector: Connector,
  tool: ToolDefinition,
  args: unknown,
  identity: Identity,
  deps: Pick<ServerDependencies, 'audit' | 'limiter'>,
): Promise<CallToolResult> {
  const started = performance.now();
  let outcome = 'ok';
  try {
    const result = await deps.limiter.run(() =>
      tool.handler(args as never, { identity, connectorId: connector.id }),
    );
    return {
      content: [{ type: 'text', text: result.text }],
      ...(result.data ? { structuredContent: result.data } : {}),
      ...(result.meta ? { _meta: result.meta } : {}),
    };
  } catch (err) {
    const described = describeError(err);
    outcome = described.code;
    return { content: [{ type: 'text', text: described.message }], isError: true };
  } finally {
    deps.audit.record({
      user: identity.email,
      connector: connector.id,
      tool: tool.name,
      outcome,
      durationMs: Math.round(performance.now() - started),
    });
  }
}

/** One MCP server for one connector and one authenticated caller (stateless: built per request). */
export interface ConnectorServer {
  server: McpServer;
  /**
   * Writes an audit line for every `tools/call` in the request body that never reached a tool
   * handler (the SDK refused it: unknown tool, invalid arguments). Call it after the request is handled.
   */
  auditRefusedCalls(body: unknown): void;
}

/** JSON-RPC ids 1 and "1" are different requests. */
function idKey(id: RequestId): string {
  return `${typeof id}:${id}`;
}

/**
 * The tools/call requests of a body. The tool name is kept only when the connector has a tool of
 * that name: a name the client invented may hold anything, and the audit log must not repeat it.
 */
function toolCalls(body: unknown, known: ReadonlySet<string>): { key: string; name: string }[] {
  const messages = Array.isArray(body) ? body : [body];
  return messages.flatMap((message) => {
    if (typeof message !== 'object' || message === null) return [];
    const { method, id, params } = message as { method?: unknown; id?: unknown; params?: { name?: unknown } };
    if (method !== 'tools/call' || (typeof id !== 'string' && typeof id !== 'number')) return [];
    const name = typeof params?.name === 'string' && known.has(params.name) ? params.name : '<unknown>';
    return [{ key: idKey(id), name }];
  });
}

/** Methods a caller with the shared key but no usable email may send: the handshake and the fixed tool list. */
const KEY_ONLY_METHODS = new Set(['initialize', 'ping', 'tools/list']);

/**
 * Whether every message of a request body is one a caller with the shared key but no usable email may send:
 * `initialize`, `ping`, `tools/list` or a notification. An empty batch, or anything that is not a JSON-RPC message
 * with a method, is not.
 */
export function isKeyOnlyRequest(body: unknown): boolean {
  const messages = Array.isArray(body) ? body : [body];
  if (messages.length === 0) return false;
  return messages.every((message) => {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return false;
    const { method } = message as { method?: unknown };
    if (typeof method !== 'string') return false;
    return KEY_ONLY_METHODS.has(method) || /^notifications\/[a-z_/]+$/i.test(method);
  });
}

/** Methods whose answer depends on a connector's extras. */
const EXTRAS_METHODS = new Set(['tools/list', 'resources/list', 'resources/read', 'resources/templates/list']);

function messagesOf(body: unknown): { method?: unknown; params?: { name?: unknown; uri?: unknown } }[] {
  return (Array.isArray(body) ? body : [body]).filter((m): m is object => typeof m === 'object' && m !== null);
}

/**
 * The connector's extras for this caller, when the request needs them: it lists or reads tools or pages, or calls
 * a tool or reads a page the connector does not define itself. Any other request (a call to a fixed tool) costs
 * nothing. A failure counts as no extras. The connector runs its outside calls under the hub's concurrency cap
 * through `limit`, so an answer it keeps in memory is served even when the hub is busy.
 */
export async function loadExtras(
  connector: Connector,
  identity: Identity,
  body: unknown,
  deps: Pick<ServerDependencies, 'limiter'>,
): Promise<ConnectorExtras | undefined> {
  if (!connector.extras) return undefined;
  const ownTools = new Set(connector.tools.map((tool) => tool.name));
  const ownCards = new Set((connector.cards ?? []).map((card) => card.uri));
  const calledTools: string[] = [];
  const readResources: string[] = [];
  let needed = false;
  for (const message of messagesOf(body)) {
    const { method, params } = message;
    if (typeof method !== 'string') continue;
    if (method === 'tools/call') {
      if (typeof params?.name === 'string' && !ownTools.has(params.name)) {
        calledTools.push(params.name);
        needed = true;
      }
      continue;
    }
    if (!EXTRAS_METHODS.has(method)) continue;
    if (method === 'resources/read') {
      // Reading one of the connector's own cards needs nothing from it.
      if (typeof params?.uri === 'string' && !ownCards.has(params.uri)) {
        readResources.push(params.uri);
        needed = true;
      }
      continue;
    }
    needed = true;
  }
  if (!needed) return undefined;
  const extras = connector.extras;
  try {
    const found = await extras({
      identity,
      connectorId: connector.id,
      calledTools,
      readResources,
      limit: (task) => deps.limiter.run(task),
    });
    return acceptExtras(connector, found);
  } catch {
    return undefined;
  }
}

/**
 * `identity` is null for a caller with the shared key but no usable email: such a server lists the connector's own
 * tools and runs none of them (the hub lets that caller send only `isKeyOnlyRequest` bodies; this is a second guard).
 */
export function createConnectorServer(
  connector: Connector,
  identity: Identity | null,
  deps: ServerDependencies,
  extras?: ConnectorExtras,
): ConnectorServer {
  const started = performance.now();
  // How many calls reached a handler, per request id and tool; a batch may repeat an id.
  const handled = new Map<string, number>();
  const tools = [...connector.tools, ...(extras?.tools ?? [])];
  const cards: CardDefinition[] = [...(connector.cards ?? []), ...(extras?.cards ?? [])];
  const known = new Set(tools.map((tool) => tool.name));
  const server = new McpServer({ name: `sapp-mcp-hub/${connector.id}`, title: connector.title, version: deps.version });
  for (const card of cards) {
    // The resource name is the page's file name, like "jobs.html": the uri itself is the identifier.
    const name = card.uri.slice(card.uri.lastIndexOf('/') + 1);
    const page = card.html;
    registerAppResource(server, name, card.uri, { title: card.title, description: card.description }, async () => ({
      contents: [
        {
          uri: card.uri,
          mimeType: RESOURCE_MIME_TYPE,
          // A page given as a function fetches it itself, under `limit` of the extras that made it.
          text: typeof page === 'string' ? page : await page(),
        },
      ],
    }));
  }
  for (const tool of tools) {
    const config = {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.readOnly ? { readOnlyHint: true } : undefined,
    };
    const handler = (args: unknown, extra: { requestId: RequestId }) => {
      const key = `${idKey(extra.requestId)}|${tool.name}`;
      handled.set(key, (handled.get(key) ?? 0) + 1);
      if (identity === null) {
        return Promise.resolve<CallToolResult>({
          content: [{ type: 'text', text: describeError(new HubError('NO_PERMISSION')).message }],
          isError: true,
        });
      }
      return runTool(connector, tool, args, identity, deps);
    };
    const ui = {
      ...(tool.card !== undefined ? { resourceUri: tool.card } : {}),
      ...(tool.visibility !== undefined ? { visibility: [...tool.visibility] } : {}),
    };
    if (Object.keys(ui).length === 0) server.registerTool(tool.name, config, handler);
    else registerAppTool(server, tool.name, { ...config, _meta: { ui } }, handler);
  }
  return {
    server,
    auditRefusedCalls(body) {
      if (identity === null) return;
      const remaining = new Map(handled);
      for (const call of toolCalls(body, known)) {
        const key = `${call.key}|${call.name}`;
        const count = remaining.get(key) ?? 0;
        if (count > 0) {
          remaining.set(key, count - 1);
          continue;
        }
        deps.audit.record({
          user: identity.email,
          connector: connector.id,
          tool: call.name,
          outcome: 'REFUSED',
          durationMs: Math.round(performance.now() - started),
        });
      }
    },
  };
}
