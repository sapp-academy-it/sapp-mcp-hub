import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTalentHubConnector } from '@sapp-mcp-hub/connector-talenthub';
import { concurrencyLimiter, headerIdentity, HubError, type AuditEntry } from '@sapp-mcp-hub/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createHubApp } from '../src/app';

const KEY = 'test-shared-key-0123456789';
const ADMIN = 'admin@sapp.edu.vn';
const HM = 'hm.one@sapp.edu.vn';
const NOBODY = 'guest@sapp.edu.vn';

const OVERVIEW = { id: 'overview', title: 'Tổng quan', description: 'Số liệu tuyển dụng.' };
const APPROVALS = { id: 'approval-center', title: 'Trung tâm duyệt', description: '' };
const PAGE = '<!doctype html><html><head><title>x</title></head><body><div id="root"></div></body></html>';

interface Request {
  version: number;
  caller: string;
  args: Record<string, unknown>;
}

/** A TalentHub that knows two roles: the admin has two screens, the HM one; anyone else has none. */
function fakeTalentHub() {
  const screens: Record<string, unknown[]> = { [ADMIN]: [OVERVIEW, APPROVALS], [HM]: [OVERVIEW] };
  const state = { down: false, screens, page: PAGE, hold: undefined as Promise<void> | undefined, pageGone: false, pageHold: undefined as Promise<void> | undefined };
  const calls: { fn: string; caller: string; args: Record<string, unknown> }[] = [];
  const run = async (fn: string, params: unknown[]) => {
    const { caller, args } = params[0] as Request;
    calls.push({ fn, caller, args });
    if (fn === 'mcp_pendingApprovals' && state.hold) await state.hold;
    if (fn === 'mcp_miniAppPage' && state.pageHold) await state.pageHold;
    if (state.down) throw new HubError('UPSTREAM_FAILED');
    const own = state.screens[caller];
    if (!own) return { ok: false, error: { code: 'NO_PERMISSION' } };
    if (fn === 'mcp_listMiniApps') return { ok: true, data: { apps: own } };
    if (fn === 'mcp_miniAppPage') {
      if (state.pageGone) return { ok: false, error: { code: 'NOT_FOUND' } };
      return { ok: true, data: { html: state.page } };
    }
    if (fn === 'mcp_pendingApprovals') return { ok: true, data: { items: [] } };
    if (fn === 'mcp_miniAppData') {
      if (!own.some((s) => (s as { id: string }).id === args.appId)) return { ok: false, error: { code: 'NO_PERMISSION' } };
      return { ok: true, data: { app: args.appId, action: args.action, openJobs: 4 } };
    }
    return { ok: false, error: { code: 'NOT_FOUND' } };
  };
  return { state, calls, run };
}

let servers: Server[] = [];
afterEach(() => {
  for (const s of servers) s.close();
  servers = [];
});

async function start(appsCacheMs = 300_000, options: { cacheMs?: number; maxConcurrent?: number } = {}) {
  const talentHub = fakeTalentHub();
  const audit: AuditEntry[] = [];
  let clock = 0;
  const connector = createTalentHubConnector({
    client: { run: talentHub.run },
    webUrl: 'https://talenthub.example/exec',
    cacheMs: options.cacheMs ?? 0,
    appsCacheMs,
    now: () => clock,
  });
  const app = createHubApp({
    connectors: [connector],
    identity: headerIdentity({ sharedKey: KEY, allowedDomain: 'sapp.edu.vn' }),
    audit: { record: (entry) => audit.push(entry) },
    limiter: concurrencyLimiter(options.maxConcurrent ?? 5),
    version: 'test',
  });
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  servers.push(server);
  const url = new URL('/mcp/talenthub', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const clients: Client[] = [];
  const as = async (email: string) => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { 'x-hub-key': KEY, 'x-user-email': email } } }));
    clients.push(client);
    return client;
  };
  /** A client with the right key and the email placeholder left unreplaced, as SAPP Copilot probes a server. */
  const probe = async () => {
    const client = new Client({ name: 'probe', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(url, { requestInit: { headers: { 'x-hub-key': KEY, 'x-user-email': '{{LIBRECHAT_USER_EMAIL}}' } } }),
    );
    clients.push(client);
    return client;
  };
  const advance = (ms: number) => {
    clock += ms;
  };
  const close = () => Promise.all(clients.map((c) => c.close()));
  return { talentHub, audit, as, probe, advance, close };
}

const screenTools = (tools: { name: string }[]) => tools.map((t) => t.name).filter((n) => n.startsWith('talenthub_screen_') || n === 'talenthub_mini_app_data');
const text = (result: unknown) => ((result as { content: { text: string }[] }).content[0]?.text ?? '');

describe('TalentHub mini apps through the hub', () => {
  it('lists only the fixed tools to a probe with no usable email, without asking TalentHub anything', async () => {
    const { talentHub, audit, probe, close } = await start();
    const client = await probe();
    const names = (await client.listTools()).tools.map((t) => t.name);
    await close();
    expect(screenTools(names.map((name) => ({ name })))).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['talenthub_list_jobs', 'talenthub_pending_approvals']));
    expect(talentHub.calls).toEqual([]);
    expect(audit).toEqual([]);
  });

  it('lists, for each person, exactly the screens their role allows, plus the data tool for pages only', async () => {
    const hub = await start();
    const admin = await (await hub.as(ADMIN)).listTools();
    const hm = await (await hub.as(HM)).listTools();
    await hub.close();
    expect(screenTools(admin.tools)).toEqual(['talenthub_screen_overview', 'talenthub_screen_approval_center', 'talenthub_mini_app_data']);
    expect(screenTools(hm.tools)).toEqual(['talenthub_screen_overview', 'talenthub_mini_app_data']);
    const overview = hm.tools.find((t) => t.name === 'talenthub_screen_overview');
    expect(overview?.title).toBe('Tổng quan');
    expect(overview?.description).toBe('Mở màn "Tổng quan" của TalentHub dưới dạng mini app. Số liệu tuyển dụng.');
    expect(overview?._meta).toEqual({ ui: { resourceUri: 'ui://talenthub/screen-overview.html' }, 'ui/resourceUri': 'ui://talenthub/screen-overview.html' });
    expect(hm.tools.find((t) => t.name === 'talenthub_mini_app_data')?._meta).toEqual({ ui: { visibility: ['app'] } });
  });

  it('lists no mini app for a person with no role, and keeps the four read tools', async () => {
    const hub = await start();
    const { tools } = await (await hub.as(NOBODY)).listTools();
    await hub.close();
    expect(tools.map((t) => t.name)).toEqual([
      'talenthub_list_jobs',
      'talenthub_job_overview',
      'talenthub_overdue_jobs',
      'talenthub_pending_approvals',
    ]);
  });

  it('serves the screen page from TalentHub with the bridge first in <head>, as one document', async () => {
    const hub = await start();
    const client = await hub.as(HM);
    const page = await client.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    await hub.close();
    const html = (page.contents[0] as { text: string }).text;
    expect(page.contents[0]?.mimeType).toBe('text/html;profile=mcp-app');
    expect(html.startsWith('<!doctype html><html><head><script>window.__SAPP_HUB_APP__={"app":"overview","dataTool":"talenthub_mini_app_data"};</script><script>')).toBe(true);
    expect(html.endsWith('<title>x</title></head><body><div id="root"></div></body></html>')).toBe(true);
    expect(hub.talentHub.calls.filter((c) => c.fn === 'mcp_miniAppPage')).toEqual([{ fn: 'mcp_miniAppPage', caller: HM, args: { appId: 'overview' } }]);
  });

  it('opens a screen with its "load" data and passes a page data call on as the signed-in person', async () => {
    const hub = await start();
    const client = await hub.as(HM);
    const opened = await client.callTool({ name: 'talenthub_screen_overview', arguments: {} });
    const asked = await client.callTool({
      name: 'talenthub_mini_app_data',
      arguments: { app: 'overview', action: 'byDivision', params: { division: 'Kinh doanh', email: ADMIN } },
    });
    await hub.close();
    expect(opened.structuredContent).toEqual({ app: 'overview', action: 'load', openJobs: 4 });
    expect(asked.structuredContent).toEqual({ app: 'overview', action: 'byDivision', openJobs: 4 });
    expect(hub.talentHub.calls.filter((c) => c.fn === 'mcp_miniAppData')).toEqual([
      { fn: 'mcp_miniAppData', caller: HM, args: { appId: 'overview', action: 'load', params: {} } },
      { fn: 'mcp_miniAppData', caller: HM, args: { appId: 'overview', action: 'byDivision', params: { division: 'Kinh doanh', email: ADMIN } } },
    ]);
  });

  it('refuses a screen outside the person\'s list, by tool or by a crafted id, without asking TalentHub for its data', async () => {
    const hub = await start();
    const client = await hub.as(HM);
    const byTool = await client.callTool({ name: 'talenthub_screen_approval_center', arguments: {} });
    const byId = await client.callTool({ name: 'talenthub_mini_app_data', arguments: { app: 'approval-center', action: 'load' } });
    const page = await client.readResource({ uri: 'ui://talenthub/screen-approval-center.html' });
    await hub.close();
    expect([byTool.isError, text(byTool)]).toEqual([true, 'Bạn không có quyền thực hiện việc này.']);
    expect([byId.isError, text(byId)]).toEqual([true, 'Bạn không có quyền thực hiện việc này.']);
    expect((page.contents[0] as { text: string }).text).toContain('Bạn không có quyền mở màn này, hoặc màn đã bị gỡ khỏi TalentHub.');
    expect(hub.talentHub.calls.filter((c) => c.fn !== 'mcp_listMiniApps')).toEqual([]);
    expect(hub.audit.map((a) => `${a.tool}:${a.outcome}`)).toEqual([
      'talenthub_screen_approval_center:NO_PERMISSION',
      'talenthub_mini_app_data:NO_PERMISSION',
    ]);
  });

  it('refuses the data tool to a person with no role, in plain words', async () => {
    const hub = await start();
    const result = await (await hub.as(NOBODY)).callTool({ name: 'talenthub_mini_app_data', arguments: { app: 'overview', action: 'load' } });
    await hub.close();
    expect([result.isError, text(result)]).toEqual([true, 'Bạn không có quyền thực hiện việc này.']);
    expect(hub.talentHub.calls.map((c) => c.fn)).toEqual(['mcp_listMiniApps']);
  });

  it('shows TalentHub\'s refusal of a data call as the no-permission message, when a role was removed after listing', async () => {
    const hub = await start();
    const client = await hub.as(HM);
    await client.listTools();
    hub.talentHub.state.screens[HM] = [];
    const result = await client.callTool({ name: 'talenthub_mini_app_data', arguments: { app: 'overview', action: 'load' } });
    await hub.close();
    expect([result.isError, text(result)]).toEqual([true, 'Bạn không có quyền thực hiện việc này.']);
    expect(hub.talentHub.calls.map((c) => c.fn)).toEqual(['mcp_listMiniApps', 'mcp_miniAppData']);
  });

  it('refuses a data call at once after TalentHub removes the role, even with the 30 s read cache on', async () => {
    const hub = await start(300_000, { cacheMs: 30_000 });
    const client = await hub.as(HM);
    const before = await client.callTool({ name: 'talenthub_mini_app_data', arguments: { app: 'overview', action: 'load' } });
    hub.talentHub.state.screens[HM] = [];
    const after = await client.callTool({ name: 'talenthub_mini_app_data', arguments: { app: 'overview', action: 'load' } });
    await hub.close();
    expect(before.isError).toBeFalsy();
    expect([after.isError, text(after)]).toEqual([true, 'Bạn không có quyền thực hiện việc này.']);
  });

  it('does not let one person\'s refused page hold the screen back for others', async () => {
    const hub = await start();
    const hm = await hub.as(HM);
    await hm.listTools();
    delete hub.talentHub.state.screens[HM];
    const refused = await hm.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    const admin = await (await hub.as(ADMIN)).readResource({ uri: 'ui://talenthub/screen-overview.html' });
    await hub.close();
    expect((refused.contents[0] as { text: string }).text).toContain('Bạn không có quyền mở màn này');
    expect((admin.contents[0] as { text: string }).text).toContain('<div id="root"></div>');
  });

  it('gives a reader the page when another reader refused for the same screen was loading it at the same moment', async () => {
    const hub = await start();
    const [hm, admin] = await Promise.all([hub.as(HM), hub.as(ADMIN)]);
    await Promise.all([hm.listTools(), admin.listTools()]);
    delete hub.talentHub.state.screens[HM];
    let release!: () => void;
    hub.talentHub.state.pageHold = new Promise<void>((resolve) => (release = resolve));
    const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
    // The admin's read comes while TalentHub is still answering the HM's: it must not get the HM's refusal.
    const hmRead = hm.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    await pause();
    const adminRead = admin.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    await pause();
    hub.talentHub.state.pageHold = undefined;
    release();
    const [refused, allowed] = await Promise.all([hmRead, adminRead]);
    await hub.close();
    expect(hub.talentHub.calls.filter((c) => c.fn === 'mcp_miniAppPage').map((c) => c.caller)).toEqual([HM, ADMIN]);
    expect((refused.contents[0] as { text: string }).text).toContain('Bạn không có quyền mở màn này');
    expect((allowed.contents[0] as { text: string }).text).toContain('<div id="root"></div>');
  });

  it('says a screen TalentHub no longer has was removed, not that TalentHub is down', async () => {
    const hub = await start();
    hub.talentHub.state.pageGone = true;
    const page = await (await hub.as(HM)).readResource({ uri: 'ui://talenthub/screen-overview.html' });
    await hub.close();
    expect((page.contents[0] as { text: string }).text).toContain('Bạn không có quyền mở màn này, hoặc màn đã bị gỡ khỏi TalentHub.');
  });

  it('keeps a kept list, and answers in plain words, while the hub is at its concurrency cap', async () => {
    const hub = await start(300_000, { maxConcurrent: 1 });
    const hm = await hub.as(HM);
    await hm.listTools();
    let release!: () => void;
    hub.talentHub.state.hold = new Promise<void>((resolve) => (release = resolve));
    const admin = await hub.as(ADMIN);
    const busy = hm.callTool({ name: 'talenthub_pending_approvals', arguments: {} });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const kept = await hm.listTools();
    const page = await admin.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    const opened = await admin.callTool({ name: 'talenthub_screen_overview', arguments: {} });
    release();
    await busy;
    await hub.close();
    expect(screenTools(kept.tools)).toEqual(['talenthub_screen_overview', 'talenthub_mini_app_data']);
    expect((page.contents[0] as { text: string }).text).toContain('Hệ thống đang bận, vui lòng thử lại sau ít phút.');
    expect([opened.isError, text(opened)]).toEqual([true, 'Hệ thống đang bận, vui lòng thử lại sau ít phút.']);
  });

  it('asks TalentHub for a person\'s list once per 5 minutes, and shows a change after that', async () => {
    const hub = await start();
    const client = await hub.as(HM);
    await client.listTools();
    hub.talentHub.state.screens[HM] = [OVERVIEW, APPROVALS];
    const cached = await client.listTools();
    hub.advance(300_000);
    const fresh = await client.listTools();
    await hub.close();
    expect(screenTools(cached.tools)).toEqual(['talenthub_screen_overview', 'talenthub_mini_app_data']);
    expect(screenTools(fresh.tools)).toEqual(['talenthub_screen_overview', 'talenthub_screen_approval_center', 'talenthub_mini_app_data']);
    expect(hub.talentHub.calls.filter((c) => c.fn === 'mcp_listMiniApps')).toHaveLength(2);
  });

  it('keeps one person\'s list apart from another\'s', async () => {
    const hub = await start();
    const [admin, hm] = await Promise.all([hub.as(ADMIN), hub.as(HM)]);
    const [a, h] = await Promise.all([admin.listTools(), hm.listTools()]);
    const hmAgain = await hm.listTools();
    await hub.close();
    expect(screenTools(a.tools)).toContain('talenthub_screen_approval_center');
    expect(screenTools(h.tools)).not.toContain('talenthub_screen_approval_center');
    expect(screenTools(hmAgain.tools)).not.toContain('talenthub_screen_approval_center');
  });

  it('uses the last good list and page while TalentHub is down', async () => {
    const hub = await start();
    const client = await hub.as(HM);
    await client.listTools();
    await client.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    hub.talentHub.state.down = true;
    hub.advance(300_000);
    const { tools } = await client.listTools();
    const page = await client.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    await hub.close();
    expect(screenTools(tools)).toEqual(['talenthub_screen_overview', 'talenthub_mini_app_data']);
    expect((page.contents[0] as { text: string }).text).toContain('<div id="root"></div>');
  });

  it('lists no mini app and shows a message page when TalentHub is down with nothing kept, and asks again after 30 s', async () => {
    const hub = await start();
    hub.talentHub.state.down = true;
    const client = await hub.as(HM);
    const { tools } = await client.listTools();
    const page = await client.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    const opened = await client.callTool({ name: 'talenthub_screen_overview', arguments: {} });
    hub.talentHub.state.down = false;
    const held = await client.listTools();
    hub.advance(30_000);
    const after = await client.listTools();
    await hub.close();
    expect(screenTools(tools)).toEqual([]);
    expect((page.contents[0] as { text: string }).text).toContain('TalentHub đang không phản hồi, vui lòng thử lại sau ít phút.');
    expect([opened.isError, text(opened)]).toEqual([true, 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.']);
    // Within 30 s TalentHub is not asked again; after that the list comes back, the failure was not kept.
    expect(screenTools(held.tools)).toEqual([]);
    expect(screenTools(after.tools)).toEqual(['talenthub_screen_overview', 'talenthub_mini_app_data']);
    expect(hub.talentHub.calls.filter((c) => c.fn === 'mcp_listMiniApps')).toHaveLength(2);
  });

  it('shows a message page instead of a page TalentHub sends too large, and does not keep it', async () => {
    const hub = await start();
    hub.talentHub.state.page = `<html><body>${'x'.repeat(1_000_001)}</body></html>`;
    const client = await hub.as(HM);
    const big = await client.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    hub.talentHub.state.page = PAGE;
    hub.advance(30_000);
    const fixed = await client.readResource({ uri: 'ui://talenthub/screen-overview.html' });
    await hub.close();
    expect((big.contents[0] as { text: string }).text).toContain('TalentHub đang không phản hồi');
    expect((fixed.contents[0] as { text: string }).text).toContain('<div id="root"></div>');
  });

  it('never asks TalentHub for the list on a call to a fixed tool or a read of the job card', async () => {
    const hub = await start();
    const client = await hub.as(HM);
    await client.callTool({ name: 'talenthub_pending_approvals', arguments: {} });
    await client.readResource({ uri: 'ui://talenthub/jobs.html' });
    await hub.close();
    expect(hub.talentHub.calls.map((c) => c.fn)).toEqual(['mcp_pendingApprovals']);
  });
});
