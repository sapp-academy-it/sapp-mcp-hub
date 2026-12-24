import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { exampleConnector } from '@sapp-mcp-hub/connector-example';
import {
  concurrencyLimiter,
  defineConnector,
  defineTool,
  headerIdentity,
  HubError,
  type AuditEntry,
  type Connector,
} from '@sapp-mcp-hub/core';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHubApp } from '../src/app';

const KEY = 'test-shared-key-0123456789';
const EMAIL = 'ta.lead@sapp.edu.vn';

// Released by the concurrency test, so the slow tool holds its slot exactly as long as the test needs.
let releaseSlow: () => void = () => {};

// A connector whose tools fail on purpose, to check what reaches the client and the audit log.
const faultyConnector = defineConnector({
  id: 'faulty',
  title: 'Faulty',
  description: 'Tools that fail.',
  tools: [
    defineTool({
      name: 'faulty_leak',
      description: 'Throws a plain error holding personal data.',
      inputSchema: z.object({ phone: z.string() }),
      handler: async () => {
        throw new Error('candidate 0901234567 not found at /srv/data');
      },
    }),
    defineTool({
      name: 'faulty_denied',
      description: 'Throws a hub error.',
      inputSchema: z.object({}),
      handler: async () => {
        throw new HubError('NO_PERMISSION');
      },
    }),
    defineTool({
      name: 'faulty_slow',
      description: 'Waits until released.',
      inputSchema: z.object({}),
      handler: () => new Promise((resolve) => (releaseSlow = () => resolve({ text: 'done' }))),
    }),
  ],
});

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

async function startHub(options: { connectors?: Connector[]; maxConcurrent?: number } = {}) {
  const audit: AuditEntry[] = [];
  const limiter = concurrencyLimiter(options.maxConcurrent ?? 10);
  const app = createHubApp({
    connectors: options.connectors ?? [exampleConnector, faultyConnector],
    identity: headerIdentity({ sharedKey: KEY, allowedDomain: 'sapp.edu.vn' }),
    audit: { record: (entry) => audit.push(entry) },
    limiter,
    version: 'test',
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, audit, limiter };
}

async function connect(base: string, path: string, headers: Record<string, string> = { 'x-hub-key': KEY, 'x-user-email': EMAIL }) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(path, base), { requestInit: { headers } }));
  return client;
}

const initialize = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } },
});

const listTools = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
const callPing = JSON.stringify({
  jsonrpc: '2.0',
  id: 3,
  method: 'tools/call',
  params: { name: 'example_ping', arguments: { message: 'hi' } },
});
const UNAUTHENTICATED = { error: { code: 'UNAUTHENTICATED', message: 'Missing or invalid credentials.' } };

/** The JSON-RPC answer of a hub reply, whether it came as JSON or as one server-sent event. */
async function rpc(res: Response): Promise<unknown> {
  const body = await res.text();
  const data = body.startsWith('{') || body.startsWith('[') ? body : body.split('\n').find((l) => l.startsWith('data: '))?.slice(6);
  return JSON.parse(data ?? 'null');
}

function post(base: string, path: string, headers: Record<string, string>, body = initialize) {
  return fetch(new URL(path, base), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body,
  });
}

describe('MCP endpoint', () => {
  it('lists the example tools and ping answers with the caller email and connector id', async () => {
    const { base } = await startHub();
    const client = await connect(base, '/mcp/example');
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name)).toEqual(['example_ping']);
    const result = await client.callTool({ name: 'example_ping', arguments: { message: 'hi' } });
    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual([{ type: 'text', text: 'pong from example for ta.lead@sapp.edu.vn' }]);
    expect(result.structuredContent).toEqual({ connector: 'example', user: 'ta.lead@sapp.edu.vn', message: 'hi' });
    await client.close();
  });

  it('serves a client that sends one combined key header, <key>:<email>, as that email', async () => {
    const { base, audit } = await startHub();
    const client = await connect(base, '/mcp/example', { 'x-hub-key': `${KEY}:${EMAIL}` });
    const result = await client.callTool({ name: 'example_ping', arguments: { message: 'hi' } });
    await client.close();
    expect(result.content).toEqual([{ type: 'text', text: 'pong from example for ta.lead@sapp.edu.vn' }]);
    expect(audit.map((entry) => entry.user)).toEqual([EMAIL]);
  });

  it('gives a connector without cards no MCP Apps meta and no resources', async () => {
    const { base } = await startHub();
    const client = await connect(base, '/mcp/example');
    const tools = await client.listTools();
    const resources = await client.listResources().then(
      () => 'served',
      (err: Error) => err.message,
    );
    await client.close();
    expect(tools.tools.map((t) => t._meta ?? null)).toEqual([null]);
    expect(client.getServerCapabilities()?.resources).toBeUndefined();
    expect(resources).toMatch(/Method not found|does not support resources/);
  });

  it('answers 404 for a connector that is not registered', async () => {
    const { base } = await startHub();
    const res = await post(base, '/mcp/talenthub', { 'x-hub-key': KEY, 'x-user-email': EMAIL });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'UNKNOWN_CONNECTOR', message: 'No such connector.' } });
  });

  it('answers 404 for a registered connector that is not enabled', async () => {
    const { base } = await startHub({ connectors: [exampleConnector] });
    const res = await post(base, '/mcp/faulty', { 'x-hub-key': KEY, 'x-user-email': EMAIL });
    expect(res.status).toBe(404);
  });

  it.each(['/mcp/..%2Fexample', '/mcp/Example', '/mcp/%C3%A9xample', '/mcp/example%00'])(
    'answers 404 for the odd connector path %s',
    async (path) => {
      const { base } = await startHub();
      const res = await post(base, path, { 'x-hub-key': KEY, 'x-user-email': EMAIL });
      expect(res.status).toBe(404);
    },
  );

  it.each([
    ['no key', { 'x-user-email': EMAIL }],
    ['a wrong key', { 'x-hub-key': 'wrong-key-0123456789abcdef', 'x-user-email': EMAIL }],
    ['a short key', { 'x-hub-key': 'abc', 'x-user-email': EMAIL }],
    ['an empty key', { 'x-hub-key': '', 'x-user-email': EMAIL }],
    ['a key with extra characters', { 'x-hub-key': `${KEY}x`, 'x-user-email': EMAIL }],
    ['a key cut short', { 'x-hub-key': KEY.slice(0, -1), 'x-user-email': EMAIL }],
    ['a combined header with a wrong key', { 'x-hub-key': `wrong-key-0123456789abcdef:${EMAIL}` }],
    ['a combined header next to an email header', { 'x-hub-key': `${KEY}:${EMAIL}`, 'x-user-email': EMAIL }],
  ])('answers 401 to a handshake, and runs no tool, with %s', async (_label, headers) => {
    const { base, audit } = await startHub();
    for (const body of [initialize, listTools, callPing]) {
      const res = await post(base, '/mcp/example', headers, body);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(UNAUTHENTICATED);
    }
    expect(audit).toEqual([]);
  });

  it('answers 400 to a body that is not JSON', async () => {
    const { base } = await startHub();
    const res = await post(base, '/mcp/example', { 'x-hub-key': KEY, 'x-user-email': EMAIL }, '{not json');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: 'BAD_REQUEST', message: 'Bad request.' } });
  });

  it('answers 413 to a body over the limit', async () => {
    const { base } = await startHub();
    const huge = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(2 * 1024 * 1024) } });
    const res = await post(base, '/mcp/example', { 'x-hub-key': KEY, 'x-user-email': EMAIL }, huge);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large.' } });
  });

  it.each(['GET', 'DELETE'])('answers 405 to %s', async (method) => {
    const { base } = await startHub();
    const res = await fetch(new URL('/mcp/example', base), { method, headers: { 'x-hub-key': KEY, 'x-user-email': EMAIL } });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('POST');
  });
});

// The right key with no usable email: SAPP Copilot probes a server it stores with `{{LIBRECHAT_USER_EMAIL}}` unreplaced.
describe('a caller with the shared key but no usable email', () => {
  const PLACEHOLDER = '{{LIBRECHAT_USER_EMAIL}}';
  const keyed: [string, Record<string, string>][] = [
    ['the email placeholder left unreplaced', { 'x-hub-key': KEY, 'x-user-email': PLACEHOLDER }],
    ['the placeholder in the combined header', { 'x-hub-key': `${KEY}:${PLACEHOLDER}` }],
    ['no email header at all', { 'x-hub-key': KEY }],
    ['an empty email', { 'x-hub-key': KEY, 'x-user-email': '' }],
    ['an email of another domain', { 'x-hub-key': KEY, 'x-user-email': 'a@gmail.com' }],
    ['a look-alike domain', { 'x-hub-key': KEY, 'x-user-email': 'a@sapp.edu.vn.evil.com' }],
    ['an email with a second @', { 'x-hub-key': KEY, 'x-user-email': 'a@b@sapp.edu.vn' }],
    ['a combined header of another domain', { 'x-hub-key': `${KEY}:a@gmail.com` }],
    ['a combined header with no email part', { 'x-hub-key': `${KEY}:` }],
  ];

  it.each(keyed)('gets the handshake and the fixed tool list with %s', async (_label, headers) => {
    const { base, audit } = await startHub();
    const init = await post(base, '/mcp/example', headers, initialize);
    expect(init.status).toBe(200);
    expect(await rpc(init)).toMatchObject({ id: 1, result: { serverInfo: { name: 'sapp-mcp-hub/example' } } });
    const list = await post(base, '/mcp/example', headers, listTools);
    expect(list.status).toBe(200);
    expect(await rpc(list)).toMatchObject({ id: 2, result: { tools: [{ name: 'example_ping' }] } });
    expect(audit).toEqual([]);
  });

  it.each(keyed)('is refused every tool call with %s, and nothing runs', async (_label, headers) => {
    const { base, audit } = await startHub();
    const res = await post(base, '/mcp/example', headers, callPing);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(UNAUTHENTICATED);
    expect(audit).toEqual([]);
  });

  it('can connect with the MCP client and list tools, but not call one', async () => {
    const { base, audit } = await startHub();
    const client = await connect(base, '/mcp/example', { 'x-hub-key': KEY, 'x-user-email': PLACEHOLDER });
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['example_ping']);
    await expect(client.ping()).resolves.toEqual({});
    await expect(client.callTool({ name: 'example_ping', arguments: { message: 'hi' } })).rejects.toThrow(/UNAUTHENTICATED/);
    await client.close();
    expect(audit).toEqual([]);
  });

  it.each([
    ['resources/list', { jsonrpc: '2.0', id: 4, method: 'resources/list' }],
    ['resources/read', { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'ui://example/x.html' } }],
    ['resources/templates/list', { jsonrpc: '2.0', id: 4, method: 'resources/templates/list' }],
    ['prompts/list', { jsonrpc: '2.0', id: 4, method: 'prompts/list' }],
    ['an unknown method', { jsonrpc: '2.0', id: 4, method: 'admin/dump' }],
    ['a look-alike of tools/list', { jsonrpc: '2.0', id: 4, method: 'tools/listx' }],
    ['a look-alike of initialize', { jsonrpc: '2.0', id: 4, method: 'initialize ' }],
    ['"notifications" without a name', { jsonrpc: '2.0', method: 'notifications' }],
    ['a message with no method', { jsonrpc: '2.0', id: 4 }],
    ['a message whose method is not a string', { jsonrpc: '2.0', id: 4, method: 7 }],
    ['an empty batch', []],
    ['a batch of a non-object', [1]],
    ['a batch mixing tools/list with a tool call', [JSON.parse(listTools), JSON.parse(callPing)]],
  ])('is refused %s, as unauthenticated', async (_label, body) => {
    const { base, audit } = await startHub();
    const res = await post(base, '/mcp/example', { 'x-hub-key': KEY, 'x-user-email': PLACEHOLDER }, JSON.stringify(body));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(UNAUTHENTICATED);
    expect(audit).toEqual([]);
  });

  it.each([
    ['a bare null', 'null', 400],
    ['a bare number', '7', 400],
    ['a body that is not JSON', '{not json', 400],
  ])('gets the same refusal as any caller for %s, and nothing runs', async (_label, body, status) => {
    const { base, audit } = await startHub();
    const res = await post(base, '/mcp/example', { 'x-hub-key': KEY, 'x-user-email': PLACEHOLDER }, body);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: { code: 'BAD_REQUEST', message: 'Bad request.' } });
    expect(audit).toEqual([]);
  });

  it('gets 404 for a connector that is not registered, as any caller with the key', async () => {
    const { base } = await startHub();
    const res = await post(base, '/mcp/talenthub', { 'x-hub-key': KEY, 'x-user-email': PLACEHOLDER });
    expect(res.status).toBe(404);
  });

  it('gets a batch of allowed messages, a notification included', async () => {
    const { base } = await startHub();
    const batch = [{ jsonrpc: '2.0', method: 'notifications/initialized' }, JSON.parse(listTools), { jsonrpc: '2.0', id: 5, method: 'ping' }];
    const res = await post(base, '/mcp/example', { 'x-hub-key': KEY, 'x-user-email': PLACEHOLDER }, JSON.stringify(batch));
    expect(res.status).toBe(200);
    const answers = (await rpc(res)) as { id: number }[];
    expect(answers.map((a) => a.id).sort()).toEqual([2, 5]);
  });
});

describe('healthz', () => {
  it('answers 200 with the enabled connector ids and needs no key', async () => {
    const { base } = await startHub({ connectors: [exampleConnector] });
    const res = await fetch(new URL('/healthz', base));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', connectors: ['example'] });
  });
});

describe('audit and errors', () => {
  it('writes exactly one audit line per successful call, without arguments or results', async () => {
    const { base, audit } = await startHub();
    const client = await connect(base, '/mcp/example');
    await client.callTool({ name: 'example_ping', arguments: { message: 'secret-note' } });
    await client.close();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ user: EMAIL, connector: 'example', tool: 'example_ping', outcome: 'ok' });
    expect(Object.keys(audit[0]!).sort()).toEqual(['connector', 'durationMs', 'outcome', 'tool', 'user']);
    expect(JSON.stringify(audit)).not.toContain('secret-note');
  });

  it('hides an unexpected error message from the client and the audit line', async () => {
    const { base, audit } = await startHub();
    const client = await connect(base, '/mcp/faulty');
    const result = await client.callTool({ name: 'faulty_leak', arguments: { phone: '0901234567' } });
    await client.close();
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'Đã có lỗi khi xử lý yêu cầu.' }]);
    expect(audit).toEqual([expect.objectContaining({ tool: 'faulty_leak', outcome: 'INTERNAL' })]);
    expect(JSON.stringify(audit)).not.toContain('0901234567');
  });

  it('passes a hub error code and its message to the client', async () => {
    const { base, audit } = await startHub();
    const client = await connect(base, '/mcp/faulty');
    const result = await client.callTool({ name: 'faulty_denied', arguments: {} });
    await client.close();
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'Bạn không có quyền thực hiện việc này.' }]);
    expect(audit).toEqual([expect.objectContaining({ tool: 'faulty_denied', outcome: 'NO_PERMISSION' })]);
  });

  it('refuses a call over the concurrency cap with OVERLOADED instead of hanging', async () => {
    const { base, audit, limiter } = await startHub({ maxConcurrent: 1 });
    const first = await connect(base, '/mcp/faulty');
    const second = await connect(base, '/mcp/faulty');
    const slow = first.callTool({ name: 'faulty_slow', arguments: {} });
    let refused;
    try {
      await expect.poll(() => limiter.active).toBe(1);
      refused = await second.callTool({ name: 'faulty_slow', arguments: {} });
    } finally {
      releaseSlow();
    }
    expect(refused.isError).toBe(true);
    expect(refused.content).toEqual([{ type: 'text', text: 'Hệ thống đang bận, vui lòng thử lại sau ít phút.' }]);
    expect((await slow).isError).toBeFalsy();
    await first.close();
    await second.close();
    expect(audit.map((entry) => entry.outcome).sort()).toEqual(['OVERLOADED', 'ok']);
  });

  it.each([
    ['arguments of the wrong type', 'example_ping', { message: 12345678 }, 'example_ping'],
    ['a tool that does not exist', 'example_nope', {}, '<unknown>'],
    ['a tool name with characters a tool never has', 'bad name 0901234567', {}, '<unknown>'],
    ['a made-up tool name that is a phone number', '0901234567', {}, '<unknown>'],
  ])('writes one REFUSED audit line for a call the SDK refuses: %s', async (_label, name, args, logged) => {
    const { base, audit } = await startHub();
    const client = await connect(base, '/mcp/example');
    const result = await client.callTool({ name, arguments: args }).catch((err: Error) => ({ isError: true, err }));
    await client.close();
    expect(result.isError).toBe(true);
    expect(audit).toEqual([expect.objectContaining({ user: EMAIL, connector: 'example', tool: logged, outcome: 'REFUSED' })]);
    expect(JSON.stringify(audit)).not.toContain('0901234567');
  });

  it('keeps a refused call in the audit log when a batch reuses the request id of a handled call', async () => {
    const { base, audit } = await startHub();
    const batch = JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'example_ping', arguments: {} } },
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'example_ping', arguments: { message: 42 } } },
    ]);
    const res = await post(base, '/mcp/example', { 'x-hub-key': KEY, 'x-user-email': EMAIL }, batch);
    expect(res.status).toBe(200);
    expect(audit.map((entry) => `${entry.tool}:${entry.outcome}`)).toEqual(['example_ping:ok', 'example_ping:REFUSED']);
  });
});
