import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTalentHubConnector } from '@sapp-mcp-hub/connector-talenthub';
import { concurrencyLimiter, headerIdentity, HubError, type AuditEntry } from '@sapp-mcp-hub/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createHubApp } from '../src/app';

const KEY = 'test-shared-key-0123456789';
const PAGE = '<!doctype html><html><head><title>t</title></head><body>trang</body></html>';

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

async function startWithFakeTalentHub(options: { fail?: boolean; pageTrial?: boolean } = {}) {
  const audit: AuditEntry[] = [];
  const calls: string[] = [];
  const connector = createTalentHubConnector({
    client: {
      async run(fn) {
        calls.push(fn);
        if (options.fail) throw new HubError('UPSTREAM_FAILED');
        if (fn === 'mcp_action') return { ok: true, data: { result: [{ ma_job: 'J1', ten_vi_tri: 'Chuyên viên', ung_vien: 'Nguyễn Văn A' }] } };
        return { ok: true, data: { html: PAGE } };
      },
    },
    webUrl: 'https://talenthub.example/exec',
    pageTrial: options.pageTrial ?? true,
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
  it('lists exactly the two read tools, the page tool and the page action tool, without asking TalentHub anything', async () => {
    const { client, calls } = await startWithFakeTalentHub();
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((t) => t.name)).toEqual(['talenthub_jobs', 'talenthub_report', 'talenthub_open_page', 'talenthub_page_action', 'talenthub_page_action_status']);
    expect(calls).toEqual([]);
  });

  it('offers no tools at all with the page trial off', async () => {
    const { client, calls } = await startWithFakeTalentHub({ pageTrial: false });
    const listed = await client.listTools().then(() => 'listed', (err: Error) => err.message);
    await client.close();
    expect(client.getServerCapabilities()?.tools).toBeUndefined();
    expect(listed).toMatch(/Method not found/);
    expect(calls).toEqual([]);
  });

  it.each([
    ['talenthub_list_jobs', {}],
    ['talenthub_job_overview', { jobId: 'JOB-THU-BCS-01' }],
    ['talenthub_overdue_jobs', { withinDays: 7 }],
    ['talenthub_pending_approvals', {}],
    ['talenthub_mini_app_data', { appId: 'overview', action: 'load', params: {} }],
    ['talenthub_screen_overview', {}],
  ])('refuses the removed tool %s as unknown, asks TalentHub nothing and audits it as refused', async (name, args) => {
    const { client, calls, audit } = await startWithFakeTalentHub();
    const result = await client.callTool({ name, arguments: args }).catch((err: Error) => ({ isError: true, error: err.message }));
    await client.close();
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
    // An unknown tool name is never repeated into the audit log.
    expect(audit.map((a) => `${a.tool}:${a.outcome}`)).toEqual(['<unknown>:REFUSED']);
  });

  it('lists only the page card as a resource, and finds no old job card or mini-app page', async () => {
    const { client, calls } = await startWithFakeTalentHub();
    const { resources } = await client.listResources();
    const readOld = async (uri: string) => client.readResource({ uri }).then(() => 'served', (err: Error) => err.message);
    const jobs = await readOld('ui://talenthub/jobs.html');
    const screen = await readOld('ui://talenthub/screen-overview.html');
    await client.close();
    expect(resources.map((r) => r.uri)).toEqual(['ui://talenthub/page.html']);
    expect(jobs).toMatch(/not found/i);
    expect(screen).toMatch(/not found/i);
    expect(calls).toEqual([]);
  });

  it('answers talenthub_jobs as the signed-in person, read-only, and audits it without the result', async () => {
    const { client, calls, audit } = await startWithFakeTalentHub();
    const { tools } = await client.listTools();
    const result = await client.callTool({ name: 'talenthub_jobs', arguments: {} });
    await client.close();
    expect(tools.find((t) => t.name === 'talenthub_jobs')?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === 'talenthub_report')?.annotations?.readOnlyHint).toBe(true);
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result)).not.toMatch(/Nguyễn Văn A/);
    expect(calls).toEqual(['mcp_action']);
    expect(audit).toEqual([expect.objectContaining({ user: 'hm.one@sapp.edu.vn', tool: 'talenthub_jobs', outcome: 'ok' })]);
    expect(JSON.stringify(audit)).not.toMatch(/J1|Chuyên viên/);
  });

  it('opens the page as the signed-in person', async () => {
    const { client, calls, audit } = await startWithFakeTalentHub();
    const result = await client.callTool({ name: 'talenthub_open_page', arguments: {} });
    await client.close();
    expect(result.isError).toBeFalsy();
    expect(calls).toEqual(['mcp_renderPage']);
    expect(audit.map((a) => `${a.user}:${a.tool}:${a.outcome}`)).toEqual(['hm.one@sapp.edu.vn:talenthub_open_page:ok']);
  });

  it('shows the source-failure message and audits UPSTREAM_FAILED when TalentHub cannot be reached', async () => {
    const { client, audit } = await startWithFakeTalentHub({ fail: true });
    const result = await client.callTool({ name: 'talenthub_open_page', arguments: {} });
    await client.close();
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.' }]);
    expect(audit.map((a) => `${a.tool}:${a.outcome}`)).toEqual(['talenthub_open_page:UPSTREAM_FAILED']);
  });
});
