import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { AuditLog } from './audit';
import type { Connector, ToolDefinition } from './connector';
import { describeError } from './errors';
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

export function createConnectorServer(connector: Connector, identity: Identity, deps: ServerDependencies): ConnectorServer {
  const started = performance.now();
  // How many calls reached a handler, per request id and tool; a batch may repeat an id.
  const handled = new Map<string, number>();
  const known = new Set(connector.tools.map((tool) => tool.name));
  const server = new McpServer({ name: `sapp-mcp-hub/${connector.id}`, title: connector.title, version: deps.version });
  for (const card of connector.cards ?? []) {
    // The resource name is the page's file name, like "jobs.html": the uri itself is the identifier.
    const name = card.uri.slice(card.uri.lastIndexOf('/') + 1);
    registerAppResource(server, name, card.uri, { title: card.title, description: card.description }, () => ({
      contents: [{ uri: card.uri, mimeType: RESOURCE_MIME_TYPE, text: card.html }],
    }));
  }
  for (const tool of connector.tools) {
    const config = {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.readOnly ? { readOnlyHint: true } : undefined,
    };
    const handler = (args: unknown, extra: { requestId: RequestId }) => {
      const key = `${idKey(extra.requestId)}|${tool.name}`;
      handled.set(key, (handled.get(key) ?? 0) + 1);
      return runTool(connector, tool, args, identity, deps);
    };
    if (tool.card === undefined) server.registerTool(tool.name, config, handler);
    else registerAppTool(server, tool.name, { ...config, _meta: { ui: { resourceUri: tool.card } } }, handler);
  }
  return {
    server,
    auditRefusedCalls(body) {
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
