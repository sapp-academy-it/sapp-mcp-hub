import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  concurrencyLimiter,
  createConnectorServer,
  defineConnector,
  defineTool,
  isKeyOnlyRequest,
  type AuditEntry,
} from '../src/index';

describe('isKeyOnlyRequest', () => {
  it.each([
    ['initialize', { jsonrpc: '2.0', id: 1, method: 'initialize' }],
    ['ping', { jsonrpc: '2.0', id: 1, method: 'ping' }],
    ['tools/list', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
    ['a notification', { jsonrpc: '2.0', method: 'notifications/initialized' }],
    ['a batch of allowed messages', [{ jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]],
  ])('allows %s', (_label, body) => {
    expect(isKeyOnlyRequest(body)).toBe(true);
  });

  it.each([
    ['tools/call', { jsonrpc: '2.0', id: 1, method: 'tools/call' }],
    ['resources/read', { jsonrpc: '2.0', id: 1, method: 'resources/read' }],
    ['a look-alike method', { jsonrpc: '2.0', id: 1, method: 'tools/list/' }],
    ['"notifications/" with no name', { jsonrpc: '2.0', method: 'notifications/' }],
    ['null', null],
    ['a number', 7],
    ['a string', 'tools/list'],
    ['an empty object', {}],
    ['an empty batch', []],
    ['a nested batch', [[{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]]],
    ['a batch with one tool call', [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'tools/call' }]],
  ])('refuses %s', (_label, body) => {
    expect(isKeyOnlyRequest(body)).toBe(false);
  });
});

describe('createConnectorServer without an identity', () => {
  it('lists the tools but runs none and writes no audit line, even when a call reaches it', async () => {
    let ran = 0;
    const connector = defineConnector({
      id: 'probe',
      title: 'Probe',
      description: 'd',
      tools: [
        defineTool({
          name: 'probe_run',
          description: 'd',
          inputSchema: z.object({}),
          handler: async () => {
            ran += 1;
            return { text: 'ran' };
          },
        }),
      ],
    });
    const audit: AuditEntry[] = [];
    const deps = { audit: { record: (e: AuditEntry) => audit.push(e) }, limiter: concurrencyLimiter(1), version: 't' };
    const { server, auditRefusedCalls } = createConnectorServer(connector, null, deps);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 't', version: '1' });
    await client.connect(clientSide);

    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['probe_run']);
    const result = await client.callTool({ name: 'probe_run', arguments: {} });
    auditRefusedCalls({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'probe_run' } });
    await client.close();

    expect(result).toEqual({ content: [{ type: 'text', text: 'Bạn không có quyền thực hiện việc này.' }], isError: true });
    expect(ran).toBe(0);
    expect(audit).toEqual([]);
  });
});
