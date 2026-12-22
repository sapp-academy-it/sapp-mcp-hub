import type { z } from 'zod';
import type { Identity } from './identity';

/** What a tool handler knows about the call besides its arguments. */
export interface ToolContext {
  identity: Identity;
  connectorId: string;
}

/**
 * A tool's answer: text for the model, optional structured data for clients that read it, and optional
 * metadata (`_meta` of the result) for a card; the text does not change when meta is added.
 */
export interface ToolResult {
  text: string;
  data?: Record<string, unknown>;
  meta?: Record<string, unknown>;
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
  /**
   * The uri of one of the connector's cards. A client that supports MCP Apps shows that card with
   * the tool's result; other clients read the text as before.
   */
  card?: string;
  /**
   * Who may call the tool, as MCP Apps says it: "model" (the assistant) and "app" (a card of this connector).
   * Left out, both. A tool for "app" only is hidden from the assistant and serves a card's own calls.
   */
  visibility?: readonly ('model' | 'app')[];
  handler(args: z.output<S>, context: ToolContext): Promise<ToolResult>;
}

/**
 * An MCP App card: one self-contained HTML page that a host shows in the chat for a tool's result.
 * The same page is served to every user; it holds no data and gets the result from the host.
 */
export interface CardDefinition {
  /** ui://<connector id>/<name>.html */
  uri: string;
  title: string;
  description?: string;
  /** The page itself, or a function that gives it when a host reads it (for a page fetched from elsewhere). */
  html: string | (() => Promise<string>);
}

/** What a connector adds for one caller and one request: tools and cards that depend on who asks. */
export interface ConnectorExtras {
  tools: ToolDefinition[];
  cards: CardDefinition[];
}

/** One request as the connector's extras see it: who asks, and which tools and pages the request names. */
export interface ExtrasRequest extends ToolContext {
  /** Names of the tools the request calls that the connector does not define itself. */
  calledTools: string[];
  /** Uris of the pages the request reads that the connector does not define itself. */
  readResources: string[];
  /**
   * Runs one call to an outside system under the hub's concurrency cap; over the cap it fails at once with
   * OVERLOADED. A connector wraps only its real outside calls in it, not what it serves from memory.
   */
  limit<T>(task: () => Promise<T>): Promise<T>;
}

export type Environment = Record<string, string | undefined>;

export interface Connector {
  /** Lower case letters, digits and hyphens; the hub serves the connector at /mcp/<id>. */
  id: string;
  title: string;
  description: string;
  tools: ToolDefinition[];
  /** MCP App cards that the connector's tools point to. */
  cards?: CardDefinition[];
  /**
   * Tools and cards that exist only for some callers, such as the screens a person's role allows. Called once per
   * request that lists or reads them, or calls one; it should not throw (a failure counts as adding nothing).
   */
  extras?(request: ExtrasRequest): Promise<ConnectorExtras>;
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

/** A card's uri lives under its connector: ui://<connector id>/<name>.html. */
export function cardUriPattern(connectorId: string): RegExp {
  return new RegExp(`^ui://${connectorId.replace(/-/g, '\\-')}/[a-z][a-z0-9-]{0,39}\\.html$`);
}

export function defineTool<S extends z.ZodObject>(tool: ToolDefinition<S>): ToolDefinition {
  return tool as unknown as ToolDefinition;
}

export function defineConnector(connector: Connector): Connector {
  if (!CONNECTOR_ID_PATTERN.test(connector.id)) {
    throw new Error(`Connector id "${connector.id}" must match ${CONNECTOR_ID_PATTERN}.`);
  }
  const cardPattern = cardUriPattern(connector.id);
  const cards = new Set<string>();
  for (const card of connector.cards ?? []) {
    if (!cardPattern.test(card.uri)) {
      throw new Error(`Card uri "${card.uri}" in connector "${connector.id}" must match ${cardPattern}.`);
    }
    if (cards.has(card.uri)) throw new Error(`Connector "${connector.id}" defines card "${card.uri}" twice.`);
    if (typeof card.html === 'string' && card.html.trim() === '') throw new Error(`Card "${card.uri}" in connector "${connector.id}" has no HTML.`);
    cards.add(card.uri);
  }
  const names = new Set<string>();
  for (const tool of connector.tools) {
    if (!TOOL_NAME_PATTERN.test(tool.name)) {
      throw new Error(`Tool name "${tool.name}" in connector "${connector.id}" must match ${TOOL_NAME_PATTERN}.`);
    }
    if (names.has(tool.name)) throw new Error(`Connector "${connector.id}" defines tool "${tool.name}" twice.`);
    if (tool.card !== undefined && !cards.has(tool.card)) {
      throw new Error(`Tool "${tool.name}" in connector "${connector.id}" points to card "${tool.card}", which it does not define.`);
    }
    names.add(tool.name);
  }
  return connector;
}

/**
 * The part of a connector's extras that can be served: a tool or card that breaks the connector's own rules (a bad
 * name or uri, a name or uri the connector or an earlier extra already uses, an empty page, a card that does not
 * exist) is dropped, so one bad entry from an outside system never takes the connector down.
 */
export function acceptExtras(connector: Connector, extras: ConnectorExtras): ConnectorExtras {
  const cardPattern = cardUriPattern(connector.id);
  const uris = new Set((connector.cards ?? []).map((card) => card.uri));
  const cards = extras.cards.filter((card) => {
    const ok =
      cardPattern.test(card.uri) &&
      !uris.has(card.uri) &&
      (typeof card.html !== 'string' || card.html.trim() !== '');
    if (ok) uris.add(card.uri);
    return ok;
  });
  const names = new Set(connector.tools.map((tool) => tool.name));
  const tools = extras.tools.filter((tool) => {
    const ok =
      TOOL_NAME_PATTERN.test(tool.name) && !names.has(tool.name) && (tool.card === undefined || uris.has(tool.card));
    if (ok) names.add(tool.name);
    return ok;
  });
  return { tools, cards };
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
