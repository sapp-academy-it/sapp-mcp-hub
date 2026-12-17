import { exampleConnector } from '@sapp-mcp-hub/connector-example';
import { talenthubConnector } from '@sapp-mcp-hub/connector-talenthub';
import type { Connector } from '@sapp-mcp-hub/core';

/** Every connector the hub can serve. Add a new connector here (and to this package's dependencies). */
export const connectors: readonly Connector[] = [exampleConnector, talenthubConnector];
