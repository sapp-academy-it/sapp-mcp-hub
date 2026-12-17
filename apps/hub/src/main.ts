import { connectors } from '@sapp-mcp-hub/connectors';
import { concurrencyLimiter, headerIdentity, jsonAuditLog, selectConnectors } from '@sapp-mcp-hub/core';
import { createHubApp } from './app';
import { loadConfig } from './config';

const VERSION = '0.1.0';

function start(): void {
  const config = loadConfig();
  const enabled = selectConnectors(connectors, config.HUB_CONNECTORS);
  const app = createHubApp({
    connectors: enabled,
    identity: headerIdentity({ sharedKey: config.HUB_SHARED_KEY, allowedDomain: config.HUB_ALLOWED_EMAIL_DOMAIN }),
    audit: jsonAuditLog(),
    limiter: concurrencyLimiter(config.HUB_MAX_CONCURRENT),
    version: VERSION,
    bodyLimit: config.HUB_BODY_LIMIT,
  });
  app.listen(config.PORT, () => {
    console.log(
      JSON.stringify({ kind: 'started', port: config.PORT, connectors: enabled.map((connector) => connector.id) }),
    );
  });
}

try {
  start();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
