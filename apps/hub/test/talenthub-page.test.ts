import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTalentHubConnector } from '@sapp-mcp-hub/connector-talenthub';
import { concurrencyLimiter, headerIdentity, type AuditEntry } from '@sapp-mcp-hub/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createHubApp } from '../src/app';
import { withoutShim } from '../../../connectors/talenthub/test/shim-helpers';

const KEY = 'test-shared-key-0123456789';
const WEB = 'https://talenthub.example/exec';
const PAGE = '<!DOCTYPE html><html><body><script>var D0 = {"dons":[{"ten":"Nguyễn Văn A"}]};</script></body></html>';

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

async function start(pageTrial: boolean, answer: (fn: string) => unknown = () => ({ ok: true, data: { html: PAGE } })) {
  const audit: AuditEntry[] = [];
  const calls: { fn: string; params: unknown[] }[] = [];
  const connector = createTalentHubConnector({
    client: {
      async run(fn, params) {
        calls.push({ fn, params });
        return answer(fn);
      },
    },
    webUrl: WEB,
    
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
  const as = async (email: string) => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { 'x-hub-key': KEY, 'x-user-email': email } } }));
    return client;
  };
  const client = await as('hm.one@sapp.edu.vn');
  return { client, calls, audit, as };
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
    expect(resources.map((r) => r.uri)).toEqual(['ui://talenthub/page.html']);
    const card = read.contents[0] as { mimeType: string; text: string };
    expect(card.mimeType).toBe('text/html;profile=mcp-app');
    expect(card.text).toContain('<main id="card"');
    expect(card.text).not.toMatch(/<script[^>]+src=|<link\b|@import|url\(\s*['"]?https?:/i);
    // Listing and reading the card ask TalentHub nothing.
    expect(calls).toEqual([]);
  });

  it('offers neither tools nor cards when the trial is off, and a call to the page tool is refused', async () => {
    const { client, calls } = await start(false);
    const fails = (p: Promise<unknown>) => p.then(() => 'served', (e: Error) => e.message);
    const listed = await fails(client.listTools());
    const cards = await fails(client.listResources());
    const called = await fails(client.callTool({ name: 'talenthub_open_page', arguments: {} }));
    await client.close();
    expect(listed).toMatch(/Method not found/);
    expect(cards).toMatch(/Method not found/);
    expect(called).toMatch(/Method not found/);
    expect(calls).toEqual([]);
  });

  it('asks TalentHub for the signed-in user, gives the model one line, and the page only in _meta', async () => {
    const { client, calls, audit } = await start(true);
    const result = await client.callTool({ name: 'talenthub_open_page', arguments: {} });
    await client.close();
    expect(calls).toEqual([{ fn: 'mcp_renderPage', params: [{ version: 1, caller: 'hm.one@sapp.edu.vn', args: {} }] }]);
    expect(result.content).toEqual([
      { type: 'text', text: `Đã mở trang TalentHub trong khung chat. Địa chỉ TalentHub: ${WEB}` },
    ]);
    expect(result.structuredContent).toEqual({ link: WEB });
    const meta = (result._meta as Record<string, { html: string; link: string }>)['sapp/talenthub-page']!;
    expect(withoutShim(meta.html)).toBe(PAGE);
    expect(meta.link).toBe(WEB);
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

  it('lists the page action tool for cards only, not read-only, and not at all when the trial is off', async () => {
    const on = await start(true);
    const { tools } = await on.client.listTools();
    await on.client.close();
    const tool = tools.find((t) => t.name === 'talenthub_page_action');
    expect(tool?._meta).toEqual({ ui: { visibility: ['app'] } });
    expect(tool?.annotations?.readOnlyHint).toBeUndefined();
    const off = await start(false);
    const listed = await off.client.listTools().then((r) => r.tools.map((t) => t.name).join(','), (e: Error) => e.message);
    await off.client.close();
    expect(listed).toMatch(/Method not found/);
  });

  /** The token talenthub_open_page gives the card, read from _meta as the card does. */
  async function tokenOf(client: Client): Promise<string> {
    const opened = await client.callTool({ name: 'talenthub_open_page', arguments: {} });
    return (opened._meta as Record<string, { token: string }>)['sapp/talenthub-page']!.token;
  }

  it('runs an action as the signed-in user with the card\'s token, and the audit line holds no params, result or message', async () => {
    const { client, calls, audit } = await start(true, (fn: string) => (fn === 'mcp_renderPage' ? { ok: true, data: { html: PAGE } } : { ok: true, data: { result: { ten: 'Nguyễn Văn B' } } }));
    const token = await tokenOf(client);
    calls.length = 0;
    audit.length = 0;
    const result = await client.callTool({ name: 'talenthub_page_action', arguments: { fn: 'apiLuuDon', params: [{ sdt: '0901234567' }], pressId: '0123456789abcdef0123456789abcdef', token } });
    await client.close();
    expect(calls).toEqual([
      { fn: 'mcp_action', params: [{ version: 1, caller: 'hm.one@sapp.edu.vn', args: { fn: 'apiLuuDon', params: [{ sdt: '0901234567' }], pressId: '0123456789abcdef0123456789abcdef' } }] },
    ]);
    // The result travels in _meta only: the text is a fixed line and there is no structured content.
    expect(result._meta).toEqual({ 'sapp/talenthub-action': { result: { ten: 'Nguyễn Văn B' } } });
    expect(result.content).toEqual([{ type: 'text', text: 'Đã chạy thao tác.' }]);
    expect(result.structuredContent).toBeUndefined();
    expect(audit.map((a) => `${a.tool}:${a.outcome}`)).toEqual(['talenthub_page_action:ok']);
    expect(JSON.stringify(audit)).not.toMatch(/Nguyễn Văn B|0901234567|apiLuuDon/);
  });

  it('gives the page the ACTION_FAILED message as the error text and keeps it out of the audit line', async () => {
    const { client, audit } = await start(true, (fn: string) =>
      fn === 'mcp_renderPage' ? { ok: true, data: { html: PAGE } } : { ok: false, error: { code: 'ACTION_FAILED', message: 'Đơn của Nguyễn Văn C đã bị khóa.' } },
    );
    const token = await tokenOf(client);
    const result = await client.callTool({ name: 'talenthub_page_action', arguments: { fn: 'apiX', params: [], pressId: '0123456789abcdef0123456789abcdef', token } });
    await client.close();
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'Đơn của Nguyễn Văn C đã bị khóa.' }]);
    expect(JSON.stringify(audit)).not.toContain('Nguyễn Văn C');
  });

  it('refuses a caller in the arguments and a bad fn without asking TalentHub', async () => {
    const { client, calls } = await start(true);
    const token = await tokenOf(client);
    calls.length = 0;
    const withCaller = await client.callTool({ name: 'talenthub_page_action', arguments: { fn: 'apiX', params: [], pressId: '0123456789abcdef0123456789abcdef', token, caller: 'hrm@sapp.edu.vn' } });
    const badFn = await client.callTool({ name: 'talenthub_page_action', arguments: { fn: 'deleteAll', params: [], pressId: '0123456789abcdef0123456789abcdef', token } });
    await client.close();
    expect(withCaller.isError).toBe(true);
    expect(badFn.content).toEqual([{ type: 'text', text: 'Thông tin gửi lên không hợp lệ.' }]);
    expect(calls).toEqual([]);
  });

  it('refuses a call by name that has no token, an empty one, or another user\'s token, and never asks TalentHub (a model cannot write by calling the tool)', async () => {
    const { client, calls, audit, as } = await start(true);
    const other = await as('ta.lead@sapp.edu.vn');
    const othersToken = await tokenOf(other);
    calls.length = 0;
    audit.length = 0;
    const noToken = await client.callTool({ name: 'talenthub_page_action', arguments: { fn: 'apiXoaDon', params: [1], pressId: '0123456789abcdef0123456789abcdef' } });
    const empty = await client.callTool({ name: 'talenthub_page_action', arguments: { fn: 'apiXoaDon', params: [1], pressId: '0123456789abcdef0123456789abcdef', token: '' } });
    const wrongUser = await client.callTool({ name: 'talenthub_page_action', arguments: { fn: 'apiXoaDon', params: [1], pressId: '0123456789abcdef0123456789abcdef', token: othersToken } });
    await client.close();
    await other.close();
    expect([noToken.isError, empty.isError, wrongUser.isError]).toEqual([true, true, true]);
    expect(wrongUser.content).toEqual([{ type: 'text', text: 'Bạn không có quyền thực hiện việc này.' }]);
    expect(calls).toEqual([]);
    expect(audit.map((a) => `${a.tool}:${a.outcome}`)).toEqual([
      'talenthub_page_action:REFUSED',
      'talenthub_page_action:NO_PERMISSION',
      'talenthub_page_action:NO_PERMISSION',
    ]);
  });
});
