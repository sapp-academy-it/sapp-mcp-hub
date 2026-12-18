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

async function startWithFakeTalentHub(fail = false, data: unknown = { jobs: [] }) {
  const audit: AuditEntry[] = [];
  const calls: unknown[][] = [];
  const connector = createTalentHubConnector({
    client: {
      async run(_fn, params) {
        calls.push(params);
        if (fail) throw new HubError('UPSTREAM_FAILED');
        return { ok: true, data };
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

  it('announces the job card on the two job-list tools only, under both MCP Apps meta keys', async () => {
    const { client } = await startWithFakeTalentHub();
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((t) => [t.name, t._meta ?? null])).toEqual([
      ['talenthub_list_jobs', { ui: { resourceUri: 'ui://talenthub/jobs.html' }, 'ui/resourceUri': 'ui://talenthub/jobs.html' }],
      ['talenthub_job_overview', null],
      ['talenthub_overdue_jobs', { ui: { resourceUri: 'ui://talenthub/jobs.html' }, 'ui/resourceUri': 'ui://talenthub/jobs.html' }],
      ['talenthub_pending_approvals', null],
    ]);
  });

  it('serves the job card as one MCP App page that loads nothing from the network', async () => {
    const { client, calls } = await startWithFakeTalentHub();
    const { resources } = await client.listResources();
    const read = await client.readResource({ uri: 'ui://talenthub/jobs.html' });
    await client.close();
    expect(resources.map((r) => [r.uri, r.mimeType])).toEqual([['ui://talenthub/jobs.html', 'text/html;profile=mcp-app']]);
    expect(read.contents).toHaveLength(1);
    const page = read.contents[0] as { uri: string; mimeType: string; text: string };
    expect([page.uri, page.mimeType]).toEqual(['ui://talenthub/jobs.html', 'text/html;profile=mcp-app']);
    expect(page.text.startsWith('<!doctype html>')).toBe(true);
    expect(page.text).toContain('<main id="card"');
    expect(page.text.match(/<script>/g)).toHaveLength(1);
    // Nothing fetched from elsewhere: no external script, stylesheet, font or import.
    expect(page.text).not.toMatch(/<script[^>]+src=|<link\b|@import|url\(\s*['"]?https?:/i);
    // Only listing asks TalentHub, for the caller's mini apps; reading the job card does not.
    expect(calls).toEqual([[{ version: 1, caller: 'hm.one@sapp.edu.vn', args: {} }]]);
  });

  it('keeps the text answer of a job-list tool as before, and gives the card its mode and link in _meta', async () => {
    const job = {
      jobId: 'JOB-THU-BCS-01',
      title: 'Chuyên viên tuyển dụng',
      division: 'Khối Vận hành',
      level: 'Senior',
      headcount: 2,
      status: 'Đang tuyển',
      openedOn: '2026-12-01',
      dueOn: '2026-12-20',
      daysLeft: 2,
    };
    const { client } = await startWithFakeTalentHub(false, { jobs: [job] });
    const result = await client.callTool({ name: 'talenthub_list_jobs', arguments: {} });
    await client.close();
    expect(result.content).toEqual([
      {
        type: 'text',
        text: '{"jobs":[{"jobId":"JOB-THU-BCS-01","title":"Chuyên viên tuyển dụng","division":"Khối Vận hành","level":"Senior","headcount":2,"status":"Đang tuyển","openedOn":"2026-12-01","dueOn":"2026-12-20","daysLeft":2,"link":"https://talenthub.example/exec"}]}',
      },
    ]);
    expect(result.structuredContent).toEqual({ jobs: [{ ...job, link: 'https://talenthub.example/exec' }] });
    expect(result._meta).toEqual({ 'sapp/talenthub-card': { mode: { kind: 'jobs' }, link: 'https://talenthub.example/exec' } });
  });

  it('tells the card the overdue window, 7 days when the model gives none, without changing the text', async () => {
    const { client } = await startWithFakeTalentHub();
    const result = await client.callTool({ name: 'talenthub_overdue_jobs', arguments: {} });
    await client.close();
    expect(result.content).toEqual([{ type: 'text', text: '{"jobs":[]}' }]);
    expect(result._meta).toEqual({
      'sapp/talenthub-card': { mode: { kind: 'overdue', withinDays: 7 }, link: 'https://talenthub.example/exec' },
    });
  });

  it('adds no card meta to the tools without a card', async () => {
    const { client } = await startWithFakeTalentHub(false, { items: [], job: null });
    const approvals = await client.callTool({ name: 'talenthub_pending_approvals', arguments: {} });
    await client.close();
    expect(approvals.isError).toBeFalsy();
    expect(approvals._meta).toBeUndefined();
  });

  it('shows the source-failure message and audits UPSTREAM_FAILED when TalentHub cannot be reached', async () => {
    const { client, audit } = await startWithFakeTalentHub(true);
    const result = await client.callTool({ name: 'talenthub_overdue_jobs', arguments: {} });
    await client.close();
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.' }]);
    expect(result._meta).toBeUndefined();
    expect(audit.map((a) => `${a.tool}:${a.outcome}`)).toEqual(['talenthub_overdue_jobs:UPSTREAM_FAILED']);
  });
});
