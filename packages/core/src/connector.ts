import type { z } from 'zod';
import type { Identity } from './identity';

/** What a tool handler knows about the call besides its arguments. */
export interface ToolContext {
  identity: Identity;
  connectorId: string;
}

/** A tool's answer: text for the model, and optional structured data for clients that read it. */
export interface ToolResult {
  text: string;
  data?: Record<string, unknown>;
}

export interface ToolDefinition<S extends z.ZodObject = z.ZodObject> {
  /** Unique within the connector; by convention prefixed with the connector id, like "talenthub_list_jobs". */
  name: string;
  title?: string;
  /** Read by the model to decide when to call the tool. */
  description: string;
  inputSchema: S;
  /** True when the tool only reads. Shown to clients as a hint. */
  readOnly?: boolean;
  handler(args: z.output<S>, context: ToolContext): Promise<ToolResult>;
}

export type Environment = Record<string, string | undefined>;

export interface Connector {
  /** Lower case letters, digits and hyphens; the hub serves the connector at /mcp/<id>. */
  id: string;
  title: string;
  description: string;
  tools: ToolDefinition[];
  /**
   * Reads the connector's own settings when the hub starts, only if the connector is enabled.
   * Throws a message naming every missing or invalid variable; the hub then refuses to start.
   */
  configure?(env: Environment): void;
}

/** Configures every enabled connector; throws one message listing each connector that failed. */
export function configureConnectors(connectors: readonly Connector[], env: Environment): void {
  const problems: string[] = [];
  for (const connector of connectors) {
    try {
      connector.configure?.(env);
    } catch (err) {
      problems.push(`- ${connector.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (problems.length > 0) throw new Error(`Connector settings are invalid:\n${problems.join('\n')}`);
}

export const CONNECTOR_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;
export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

export function defineTool<S extends z.ZodObject>(tool: ToolDefinition<S>): ToolDefinition {
  return tool as unknown as ToolDefinition;
}

export function defineConnector(connector: Connector): Connector {
  if (!CONNECTOR_ID_PATTERN.test(connector.id)) {
    throw new Error(`Connector id "${connector.id}" must match ${CONNECTOR_ID_PATTERN}.`);
  }
  const names = new Set<string>();
  for (const tool of connector.tools) {
    if (!TOOL_NAME_PATTERN.test(tool.name)) {
      throw new Error(`Tool name "${tool.name}" in connector "${connector.id}" must match ${TOOL_NAME_PATTERN}.`);
    }
    if (names.has(tool.name)) throw new Error(`Connector "${connector.id}" defines tool "${tool.name}" twice.`);
    names.add(tool.name);
  }
  return connector;
}

/**
 * The connectors to serve: all of them, or only the ids listed. Fails on a duplicate id
 * or on a listed id that does not exist, so a typo stops the hub at start.
 */
export function selectConnectors(all: readonly Connector[], enabledIds?: readonly string[]): Connector[] {
  const byId = new Map<string, Connector>();
  for (const connector of all) {
    if (byId.has(connector.id)) throw new Error(`Two connectors share the id "${connector.id}".`);
    byId.set(connector.id, connector);
  }
  if (!enabledIds || enabledIds.length === 0) return [...byId.values()];
  return enabledIds.map((id) => {
    const connector = byId.get(id);
    if (!connector) {
      throw new Error(`Connector "${id}" is enabled but not registered. Registered: ${[...byId.keys()].join(', ')}.`);
    }
    return connector;
  });
}
