import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTalentHubConnector } from '@sapp-mcp-hub/connector-talenthub';
import { concurrencyLimiter, headerIdentity, HubError, type AuditEntry } from '@sapp-mcp-hub/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createHubApp } from '../src/app';

const KEY = 'test-shared-key-0123456789';

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

async function startWithFakeTalentHub(fail = false) {
  const audit: AuditEntry[] = [];
  const calls: unknown[][] = [];
  const connector = createTalentHubConnector({
    client: {
      async run(_fn, params) {
        calls.push(params);
        if (fail) throw new HubError('UPSTREAM_FAILED');
        return { ok: true, data: { jobs: [] } };
      },
    },
    webUrl: 'https://talenthub.example/exec',
    cacheMs: 0,
  });
  const app = createHubApp({
    connectors: [connector],
    identity: headerIdentity({ sharedKey: KEY, allowedDomain: 'sapp.edu.vn' }),
    audit: { record: (entry) => audit.push(entry) },
    limiter: concurrencyLimiter(5),
    version: 'test',
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const url = new URL('/mcp/talenthub', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers: { 'x-hub-key': KEY, 'x-user-email': 'hm.one@sapp.edu.vn' } } }),
  );
  return { client, calls, audit };
}

describe('talenthub through the hub', () => {
  it('lists the four read tools, all marked read-only', async () => {
    const { client } = await startWithFakeTalentHub();
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([
      ['talenthub_list_jobs', true],
      ['talenthub_job_overview', true],
      ['talenthub_overdue_jobs', true],
      ['talenthub_pending_approvals', true],
    ]);
  });

  it('sends the signed-in email to TalentHub, not one a tool argument names', async () => {
    const { client, calls, audit } = await startWithFakeTalentHub();
    const refused = await client
      .callTool({ name: 'talenthub_list_jobs', arguments: { email: 'ta.lead@sapp.edu.vn' } })
      .catch(() => ({ isError: true }));
    const allowed = await client.callTool({ name: 'talenthub_list_jobs', arguments: {} });
    await client.close();
    expect(refused.isError).toBe(true);
    expect(allowed.isError).toBeFalsy();
    expect(calls).toEqual([[{ version: 1, caller: 'hm.one@sapp.edu.vn', args: {} }]]);
    expect(audit.map((a) => `${a.tool}:${a.outcome}`)).toEqual(['talenthub_list_jobs:REFUSED', 'talenthub_list_jobs:ok']);
  });

  it('shows the source-failure message and audits UPSTREAM_FAILED when TalentHub cannot be reached', async () => {
    const { client, audit } = await startWithFakeTalentHub(true);
    const result = await client.callTool({ name: 'talenthub_overdue_jobs', arguments: {} });
    await client.close();
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.' }]);
    expect(audit.map((a) => `${a.tool}:${a.outcome}`)).toEqual(['talenthub_overdue_jobs:UPSTREAM_FAILED']);
  });
});
