import type { ToolDefinition } from '@sapp-mcp-hub/core';
import type { AppsScriptClient } from '@sapp-mcp-hub/google';
import { describe, expect, it } from 'vitest';
import { withoutShim } from './shim-helpers';
import { configurableTalentHubConnector, createTalentHubConnector, readTalentHubSettings } from '../src/index';

const WEB = 'https://talenthub.example/exec';
const PAGE = '<!DOCTYPE html><html><body><div id="app"></div><script>var D0 = {"dons":[{"ten":"Nguyễn Văn A"}]};</script></body></html>';
const ok = (data: unknown) => ({ ok: true, data });

function connector(answer: (fn: string, params: unknown[]) => unknown, opts: { cacheMs?: number; pageTrial?: boolean } = {}) {
  const calls: { fn: string; params: unknown[] }[] = [];
  const client: AppsScriptClient = {
    async run(fn, params) {
      calls.push({ fn, params });
      return answer(fn, params);
    },
  };
  const c = createTalentHubConnector({ client, webUrl: WEB, cacheMs: opts.cacheMs ?? 0, pageTrial: opts.pageTrial ?? true, now: () => 0 });
  const tool = c.tools.find((t) => t.name === 'talenthub_open_page') as ToolDefinition;
  const call = (args: unknown = {}, email = 'ta.lead@sapp.edu.vn') =>
    tool.handler(tool.inputSchema.parse(args), { identity: { email }, connectorId: 'talenthub' });
  return { c, calls, tool, call };
}

describe('talenthub_open_page (trial)', () => {
  it('asks mcp_renderPage with the authenticated email as caller and no arguments', async () => {
    const t = connector(() => ok({ html: PAGE }));
    await t.call({}, 'hm.one@sapp.edu.vn');
    expect(t.calls).toEqual([{ fn: 'mcp_renderPage', params: [{ version: 1, caller: 'hm.one@sapp.edu.vn', args: {} }] }]);
  });

  it('gives the model one line with the link, keeps the page out of text and data, and puts it in _meta for the card', async () => {
    const t = connector(() => ok({ html: PAGE }));
    const result = await t.call();
    expect(result.text).toBe(`Đã mở trang TalentHub trong khung chat (bản thử). Địa chỉ TalentHub: ${WEB}`);
    expect(result.data).toEqual({ link: WEB });
    const meta = (result.meta as Record<string, { html: string; link: string; token: string }>)['sapp/talenthub-page']!;
    expect(withoutShim(meta.html)).toBe(PAGE);
    expect(meta.html.startsWith('<!DOCTYPE html><script>')).toBe(true);
    expect(meta.link).toBe(WEB);
    expect(meta.token).toMatch(/^[0-9]+\.[0-9a-f]{8}\.[0-9a-f]{64}$/);
    expect(`${result.text}${JSON.stringify(result.data)}`).not.toContain('Nguyễn Văn A');
  });

  it('is read-only, announces its own card and takes no argument, so a caller cannot be passed in', () => {
    const t = connector(() => ok({ html: PAGE }));
    expect(t.tool.readOnly).toBe(true);
    expect(t.tool.card).toBe('ui://talenthub/page.html');
    expect(t.tool.inputSchema.safeParse({ caller: 'hrm@sapp.edu.vn' }).success).toBe(false);
    expect(t.tool.inputSchema.safeParse({ email: 'hrm@sapp.edu.vn' }).success).toBe(false);
  });

  it('drops fields of data other than html', async () => {
    const t = connector(() => ok({ html: PAGE, candidates: [{ phone: '0901234567' }] }));
    const result = await t.call();
    expect(JSON.stringify(result)).not.toContain('0901234567');
  });

  it.each([
    ['an empty page', { html: '' }],
    ['a number', { html: 42 }],
    ['null', { html: null }],
    ['an object', { html: { body: PAGE } }],
    ['no html at all', {}],
  ])('treats %s as a failure of TalentHub, not as a blank card', async (_name, data) => {
    const t = connector(() => ok(data));
    await expect(t.call()).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
  });

  it('shows a page of several hundred KB, and treats one over 5 MB as a failure', async () => {
    const big = `<p>${'Tuyển dụng '.repeat(40_000)}</p>`; // about 480 KB of UTF-8
    const shown = await connector(() => ok({ html: big })).call();
    expect(withoutShim((shown.meta as Record<string, { html: string }>)['sapp/talenthub-page']!.html)).toBe(big);
    // 1.8 million three-byte characters: under 5 MB as UTF-16 code units, over it as UTF-8 bytes.
    const tooBig = 'ế'.repeat(1_800_000);
    await expect(connector(() => ok({ html: tooBig })).call()).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
  });

  it('keeps Vietnamese text and emoji of the page unchanged', async () => {
    const page = '<p>Chuyên viên tư vấn tuyển sinh 🎓 — Hà Nội</p>';
    const result = await connector(() => ok({ html: page })).call();
    expect(withoutShim((result.meta as Record<string, { html: string }>)['sapp/talenthub-page']!.html)).toBe(page);
  });

  it.each(['NO_PERMISSION', 'INVALID_INPUT'])('passes TalentHub code %s on as the hub error of that code', async (code) => {
    const t = connector(() => ({ ok: false, error: { code } }));
    await expect(t.call()).rejects.toMatchObject({ code });
  });

  it('never serves the page from the cache, so two users at once each get the page built for them', async () => {
    const t = connector((_fn, params) => ok({ html: `<p>${(params[0] as { caller: string }).caller}</p>` }), { cacheMs: 60_000 });
    const [a, b] = await Promise.all([t.call({}, 'ta.one@sapp.edu.vn'), t.call({}, 'hm.one@sapp.edu.vn')]);
    await t.call({}, 'ta.one@sapp.edu.vn');
    const htmlOf = (r: { meta?: unknown }) => withoutShim((r.meta as Record<string, { html: string }>)['sapp/talenthub-page']!.html);
    expect(htmlOf(a)).toBe('<p>ta.one@sapp.edu.vn</p>');
    expect(htmlOf(b)).toBe('<p>hm.one@sapp.edu.vn</p>');
    expect(t.calls).toHaveLength(3);
  });

  it('leaves the cache of the other tools as it was', async () => {
    const t = connector(() => ok({ items: [] }), { cacheMs: 60_000 });
    const tool = t.c.tools.find((x) => x.name === 'talenthub_pending_approvals') as ToolDefinition;
    const ctx = { identity: { email: 'ta.lead@sapp.edu.vn' }, connectorId: 'talenthub' };
    await tool.handler({}, ctx);
    await tool.handler({}, ctx);
    expect(t.calls).toHaveLength(1);
  });
});

describe('the page trial switch', () => {
  const names = (tools: readonly ToolDefinition[]) => tools.map((t) => t.name);
  const four = ['talenthub_list_jobs', 'talenthub_job_overview', 'talenthub_overdue_jobs', 'talenthub_pending_approvals'];

  it('serves neither the tool nor its card when off, and both when on', () => {
    const off = connector(() => ok({}), { pageTrial: false }).c;
    expect(names(off.tools)).toEqual(four);
    expect(off.cards?.map((c) => c.uri)).toEqual(['ui://talenthub/jobs.html']);
    const on = connector(() => ok({}), { pageTrial: true }).c;
    expect(names(on.tools)).toEqual([...four, 'talenthub_open_page', 'talenthub_page_action']);
    expect(on.cards?.map((c) => c.uri)).toEqual(['ui://talenthub/jobs.html', 'ui://talenthub/page.html']);
  });

  it('is off unless TALENTHUB_PAGE_TRIAL is "true"', () => {
    const base = {
      TALENTHUB_DEPLOYMENT_ID: 'dep-1',
      TALENTHUB_WEB_URL: WEB,
      GOOGLE_OAUTH_CLIENT_ID: 'cid',
      GOOGLE_OAUTH_CLIENT_SECRET: 'secret',
      GOOGLE_OAUTH_REFRESH_TOKEN: 'refresh',
    };
    expect(readTalentHubSettings(base).TALENTHUB_PAGE_TRIAL).toBe('false');
    expect(readTalentHubSettings({ ...base, TALENTHUB_PAGE_TRIAL: ' ' }).TALENTHUB_PAGE_TRIAL).toBe('false');
    expect(() => readTalentHubSettings({ ...base, TALENTHUB_PAGE_TRIAL: 'yes' })).toThrow('missing or invalid: TALENTHUB_PAGE_TRIAL');

    const c = configurableTalentHubConnector(() => ({ run: async () => ok({ html: PAGE }) }));
    expect(names(c.tools)).toEqual(four);
    c.configure!({ ...base, TALENTHUB_PAGE_TRIAL: 'true' });
    expect(names(c.tools)).toContain('talenthub_open_page');
    expect(c.cards?.map((x) => x.uri)).toContain('ui://talenthub/page.html');
    c.configure!(base);
    expect(names(c.tools)).toEqual(four);
    // A failed configure leaves the trial off, not on from the run before.
    c.configure!({ ...base, TALENTHUB_PAGE_TRIAL: 'true' });
    expect(() => c.configure!({ TALENTHUB_PAGE_TRIAL: 'true' })).toThrow('missing or invalid');
    expect(names(c.tools)).toEqual(four);
  });
});
