import { connectors } from '@sapp-mcp-hub/connectors';
import {
  concurrencyLimiter,
  configureConnectors,
  headerIdentity,
  jsonAuditLog,
  selectConnectors,
} from '@sapp-mcp-hub/core';
import { createHubApp } from './app';
import { loadConfig } from './config';

const VERSION = '0.1.0';

function start(): void {
  const config = loadConfig();
  const enabled = selectConnectors(connectors, config.HUB_CONNECTORS);
  configureConnectors(enabled, process.env);
  const app = createHubApp({
    connectors: enabled,
    identity: headerIdentity({ sharedKey: config.HUB_SHARED_KEY, allowedDomain: config.HUB_ALLOWED_EMAIL_DOMAIN }),
    audit: jsonAuditLog(),
    limiter: concurrencyLimiter(config.HUB_MAX_CONCURRENT),
    version: VERSION,
    bodyLimit: config.HUB_BODY_LIMIT,
  });
  const server = app.listen(config.PORT, (error?: Error) => {
    if (error) {
      console.error(`Cannot listen on port ${config.PORT}: ${error.message}`);
      process.exit(1);
    }
    console.log(
      JSON.stringify({ kind: 'started', port: config.PORT, connectors: enabled.map((connector) => connector.id) }),
    );
  });
  // Stop accepting requests and let running ones finish, so `docker stop` ends cleanly.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => server.close(() => process.exit(0)));
  }
}

try {
  start();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
