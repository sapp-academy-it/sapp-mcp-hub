import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CONNECTOR_ID_PATTERN,
  createConnectorServer,
  isKeyOnlyRequest,
  loadExtras,
  type AuditLog,
  type Connector,
  type Identity,
  type IdentityResolver,
  type Limiter,
} from '@sapp-mcp-hub/core';
import express, { type ErrorRequestHandler, type Express } from 'express';

export interface HubOptions {
  connectors: readonly Connector[];
  identity: IdentityResolver;
  audit: AuditLog;
  limiter: Limiter;
  version: string;
  bodyLimit?: string;
}

function jsonError(code: string, message: string) {
  return { error: { code, message } };
}

const UNAUTHENTICATED = jsonError('UNAUTHENTICATED', 'Missing or invalid credentials.');

export function createHubApp(options: HubOptions): Express {
  const byId = new Map(options.connectors.map((connector) => [connector.id, connector]));
  const app = express();
  app.disable('x-powered-by');

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', connectors: [...byId.keys()] });
  });

  // Stateless mode: no sessions, so the GET stream and DELETE of a session are not offered.
  app.all('/mcp/:id', (req, res, next) => {
    if (req.method === 'POST') return next();
    res.set('Allow', 'POST').status(405).json(jsonError('METHOD_NOT_ALLOWED', 'Only POST is supported.'));
  });

  app.post(
    '/mcp/:id',
    (req, res, next) => {
      const identity = options.identity.resolve(req.headers);
      // The right key with no usable email: a client probing the server before any user exists (SAPP Copilot checks
      // a server it stores with `{{LIBRECHAT_USER_EMAIL}}` still unreplaced). It gets the handshake and the fixed
      // tool list only, decided once the body is read.
      const keyOnly = !identity && options.identity.hasKey?.(req.headers) === true;
      if (!identity && !keyOnly) {
        res.status(401).json(UNAUTHENTICATED);
        return;
      }
      const id = req.params.id;
      const connector = CONNECTOR_ID_PATTERN.test(id) ? byId.get(id) : undefined;
      if (!connector) {
        res.status(404).json(jsonError('UNKNOWN_CONNECTOR', 'No such connector.'));
        return;
      }
      res.locals.identity = identity;
      res.locals.connector = connector;
      next();
    },
    express.json({ limit: options.bodyLimit ?? '1mb' }),
    async (req, res) => {
      const connector = res.locals.connector as Connector;
      const identity = (res.locals.identity as Identity | null) ?? null;
      if (identity === null && !isKeyOnlyRequest(req.body)) {
        res.status(401).json(UNAUTHENTICATED);
        return;
      }
      // Without an email nothing is asked of the connector's outside system: no extras, only its fixed tools.
      const extras = identity === null ? undefined : await loadExtras(connector, identity, req.body, options);
      const { server, auditRefusedCalls } = createConnectorServer(connector, identity, options, extras);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      auditRefusedCalls(req.body);
    },
  );

  app.use((_req, res) => {
    res.status(404).json(jsonError('NOT_FOUND', 'Not found.'));
  });

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (res.headersSent) return;
    const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 413) {
      res.status(413).json(jsonError('PAYLOAD_TOO_LARGE', 'Request body too large.'));
    } else if (status === 500) {
      res.status(500).json(jsonError('INTERNAL', 'Internal error.'));
    } else {
      res.status(status).json(jsonError('BAD_REQUEST', 'Bad request.'));
    }
  };
  app.use(onError);

  return app;
}
