import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTalentHubConnector } from '@sapp-mcp-hub/connector-talenthub';
import { concurrencyLimiter, headerIdentity, type AuditEntry } from '@sapp-mcp-hub/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createHubApp } from '../src/app';

const KEY = 'test-shared-key-0123456789';
const WEB = 'https://talenthub.example/exec';
const PAGE = '<!DOCTYPE html><html><body><script>var D0 = {"dons":[{"ten":"Nguyễn Văn A"}]};</script></body></html>';

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

async function start(pageTrial: boolean, answer: () => unknown = () => ({ ok: true, data: { html: PAGE } })) {
  const audit: AuditEntry[] = [];
  const calls: { fn: string; params: unknown[] }[] = [];
  const connector = createTalentHubConnector({
    client: {
      async run(fn, params) {
        calls.push({ fn, params });
        return answer();
      },
    },
    webUrl: WEB,
    cacheMs: 0,
    pageTrial,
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

describe('talenthub page trial through the hub', () => {
  it('lists the page tool, read-only, with its own card, and serves that card as an MCP App page without data', async () => {
    const { client, calls } = await start(true);
    const { tools } = await client.listTools();
    const { resources } = await client.listResources();
    const read = await client.readResource({ uri: 'ui://talenthub/page.html' });
    await client.close();
    const tool = tools.find((t) => t.name === 'talenthub_open_page');
    expect(tool?.annotations?.readOnlyHint).toBe(true);
    expect(tool?._meta).toEqual({ ui: { resourceUri: 'ui://talenthub/page.html' }, 'ui/resourceUri': 'ui://talenthub/page.html' });
    expect(resources.map((r) => r.uri)).toEqual(['ui://talenthub/jobs.html', 'ui://talenthub/page.html']);
    const card = read.contents[0] as { mimeType: string; text: string };
    expect(card.mimeType).toBe('text/html;profile=mcp-app');
    expect(card.text).toContain('<main id="card"');
    expect(card.text).not.toMatch(/<script[^>]+src=|<link\b|@import|url\(\s*['"]?https?:/i);
    // Listing asks TalentHub for the caller's mini apps; it never fetches the page.
    expect(calls.filter((c) => c.fn === 'mcp_renderPage')).toEqual([]);
  });

  it('lists neither the tool nor its card when the trial is off', async () => {
    const { client } = await start(false);
    const { tools } = await client.listTools();
    const { resources } = await client.listResources();
    const unknown = await client
      .callTool({ name: 'talenthub_open_page', arguments: {} })
      .then((r) => JSON.stringify(r), (e: unknown) => String(e));
    await client.close();
    expect(tools.map((t) => t.name)).not.toContain('talenthub_open_page');
    expect(resources.map((r) => r.uri)).toEqual(['ui://talenthub/jobs.html']);
    expect(unknown).toBe('{"content":[{"type":"text","text":"MCP error -32602: Tool talenthub_open_page not found"}],"isError":true}');
  });

  it('asks TalentHub for the signed-in user, gives the model one line, and the page only in _meta', async () => {
    const { client, calls, audit } = await start(true);
    const result = await client.callTool({ name: 'talenthub_open_page', arguments: {} });
    await client.close();
    expect(calls).toEqual([{ fn: 'mcp_renderPage', params: [{ version: 1, caller: 'hm.one@sapp.edu.vn', args: {} }] }]);
    expect(result.content).toEqual([
      { type: 'text', text: `Đã mở trang TalentHub trong khung chat (bản thử, chỉ xem). Địa chỉ TalentHub: ${WEB}` },
    ]);
    expect(result.structuredContent).toEqual({ link: WEB });
    expect(result._meta).toEqual({ 'sapp/talenthub-page': { html: PAGE, link: WEB } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/Nguyễn Văn A|<script|D0/);
  });

  it.each([
    ['NO_PERMISSION', () => ({ ok: false, error: { code: 'NO_PERMISSION' } }), 'Bạn không có quyền thực hiện việc này.'],
    ['a shape other than { html: string }', () => ({ ok: true, data: { page: PAGE } }), 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.'],
  ])('answers %s with the hub message the other tools give, and no page', async (_name, answer, message) => {
    const { client } = await start(true, answer);
    const result = await client.callTool({ name: 'talenthub_open_page', arguments: {} });
    await client.close();
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: message }]);
    expect(result._meta).toBeUndefined();
  });
});
