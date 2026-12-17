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
export function createConnectorServer(connector: Connector, identity: Identity, deps: ServerDependencies): McpServer {
  const server = new McpServer({ name: `sapp-mcp-hub/${connector.id}`, title: connector.title, version: deps.version });
  for (const tool of connector.tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.readOnly ? { readOnlyHint: true } : undefined,
      },
      (args: unknown) => runTool(connector, tool, args, identity, deps),
    );
  }
  return server;
}
