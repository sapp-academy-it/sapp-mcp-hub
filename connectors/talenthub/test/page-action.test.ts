import type { ToolDefinition } from '@sapp-mcp-hub/core';
import type { AppsScriptClient } from '@sapp-mcp-hub/google';
import { describe, expect, it } from 'vitest';
import { insertAtHead } from '../src/apps';
import { configurableTalentHubConnector, createTalentHubConnector } from '../src/index';
import { withoutShim } from './shim-helpers';

const WEB = 'https://talenthub.example/exec';
const CTX = { identity: { email: 'hm.one@sapp.edu.vn' }, connectorId: 'talenthub' };

const PAGE = '<!DOCTYPE html><html><body>p</body></html>';

function build(answer: (fn: string, params: unknown[]) => unknown, opts: { pageTrial?: boolean; actionAnswer?: typeof answer } = {}) {
  const clock = { t: 1_000_000 };
  const calls: { client: string; fn: string; params: unknown[] }[] = [];
  const clientOf = (name: string, run: typeof answer): AppsScriptClient => ({
    async run(fn, params) {
      calls.push({ client: name, fn, params });
      const given = run(fn, params);
      // Opening the page, to get a token, works whatever else the test makes TalentHub answer.
      const opens = fn === 'mcp_renderPage' && typeof (given as { data?: { html?: unknown } })?.data?.html !== 'string';
      return opens ? { ok: true, data: { html: PAGE } } : given;
    },
  });
  const c = createTalentHubConnector({
    client: clientOf('normal', answer),
    actionClient: opts.actionAnswer ? clientOf('action', opts.actionAnswer) : undefined,
    webUrl: WEB,
    cacheMs: 60_000,
    pageTrial: opts.pageTrial ?? true,
    now: () => clock.t,
  });
  const tool = c.tools.find((t) => t.name === 'talenthub_page_action') as ToolDefinition;
  /** The token the card gets from talenthub_open_page for this user. */
  const tokenFor = async (email: string) => {
    const open = c.tools.find((t) => t.name === 'talenthub_open_page') as ToolDefinition;
    const opened = await open.handler({}, { identity: { email }, connectorId: 'talenthub' });
    return (opened.meta as Record<string, { token: string }>)['sapp/talenthub-page']!.token;
  };
  /** Runs an action with the user's own token, unless `token` says otherwise (`null` leaves it out). */
  const run = async (args: Record<string, unknown>, email = 'hm.one@sapp.edu.vn', token?: string | null) => {
    const given = token === undefined ? await tokenFor(email) : token;
    calls.length = 0;
    return tool.handler(tool.inputSchema.parse(given === null ? args : { ...args, token: given }), { identity: { email }, connectorId: 'talenthub' });
  };
  return { c, calls, tool, run, tokenFor, clock };
}

const ok = (result: unknown) => ({ ok: true, data: { result } });

describe('talenthub_page_action', () => {
  it('asks mcp_action with the signed-in email as caller, the function and its params, and returns the result', async () => {
    const t = build(() => ok({ saved: 3, ten: 'Nguyễn Văn A' }));
    const answer = await t.run({ fn: 'apiLuuDon', params: [{ id: 7 }, 'x'] }, 'ta.lead@sapp.edu.vn');
    expect(t.calls).toEqual([
      { client: 'normal', fn: 'mcp_action', params: [{ version: 1, caller: 'ta.lead@sapp.edu.vn', args: { fn: 'apiLuuDon', params: [{ id: 7 }, 'x'] } }] },
    ]);
    // The result goes to the card in _meta; the text is a fixed line and nothing is in the structured content.
    expect(answer.meta).toEqual({ 'sapp/talenthub-action': { result: { saved: 3, ten: 'Nguyễn Văn A' } } });
    expect(answer.text).toBe('Đã chạy thao tác.');
    expect(answer.data).toBeUndefined();
  });

  it('is for the page only: hidden from the assistant, not read-only, and refuses a caller or any extra field', () => {
    const t = build(() => ok(1));
    expect(t.tool.visibility).toEqual(['app']);
    expect(t.tool.readOnly).toBeUndefined();
    for (const extra of [{ caller: 'hrm@sapp.edu.vn' }, { email: 'hrm@sapp.edu.vn' }, { app: 'overview' }]) {
      expect(t.tool.inputSchema.safeParse({ fn: 'apiX', params: [], ...extra }).success).toBe(false);
    }
  });

  it.each([
    ['not starting with api', 'doSomething'],
    ['a prototype name', '__proto__'],
    ['then', 'then'],
    ['a dot in it', 'apiA.b'],
    ['a space in it', 'api A'],
    ['empty after api', 'api'],
    ['an empty name', ''],
    ['61 characters after api', `api${'a'.repeat(61)}`],
  ])('refuses fn %s and does not ask TalentHub', async (_name, fn) => {
    const t = build(() => ok(1));
    await expect(t.run({ fn, params: [] })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(t.calls).toEqual([]);
  });

  it('accepts the longest fn the pattern allows (api + 60)', async () => {
    const t = build(() => ok(1));
    await t.run({ fn: `api${'a'.repeat(60)}`, params: [] });
    expect(t.calls).toHaveLength(1);
  });

  it('measures the 4 MB in UTF-8 bytes: a string under it in characters but over it in bytes is refused', async () => {
    const t = build(() => ok(1));
    // 1.5 million three-byte characters are 4.5 MB of UTF-8 (1.5 million characters as UTF-16).
    await expect(t.run({ fn: 'apiX', params: ['ế'.repeat(1_500_000)] })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(t.calls).toEqual([]);
    await t.run({ fn: 'apiX', params: ['ế'.repeat(1_398_100)] });
    expect(t.calls).toHaveLength(1);
  });

  it('refuses params over 4 MB of JSON text before TalentHub is asked, and takes params of exactly 4 MB', async () => {
    const t = build(() => ok(1));
    // JSON text of ["aaa…"] is the string plus 4 characters: 4,194,304 characters in the first, one more in the second.
    const exact = ['a'.repeat(4 * 1024 * 1024 - 4)];
    const over = ['a'.repeat(4 * 1024 * 1024 - 3)];
    await expect(t.run({ fn: 'apiX', params: over })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(t.calls).toEqual([]);
    await t.run({ fn: 'apiX', params: exact });
    expect(t.calls).toHaveLength(1);
  });

  it('turns TalentHub codes into the hub errors the other tools use', async () => {
    for (const code of ['NO_PERMISSION', 'NOT_FOUND', 'INVALID_INPUT']) {
      const t = build(() => ({ ok: false, error: { code } }));
      await expect(t.run({ fn: 'apiX', params: [] })).rejects.toMatchObject({ code });
    }
  });

  it('returns the message of ACTION_FAILED to the page, as a failure whose text is that message', async () => {
    const t = build(() => ({ ok: false, error: { code: 'ACTION_FAILED', message: 'Ứng viên đã được chuyển bước.' } }));
    await expect(t.run({ fn: 'apiX', params: [] })).rejects.toMatchObject({ message: 'Ứng viên đã được chuyển bước.' });
  });

  it('accepts an ACTION_FAILED message of exactly 300 characters and treats one of 301 as an upstream failure with no message', async () => {
    const fail = (message: unknown) => build(() => ({ ok: false, error: { code: 'ACTION_FAILED', message } }));
    await expect(fail('a'.repeat(300)).run({ fn: 'apiX', params: [] })).rejects.toMatchObject({ message: 'a'.repeat(300) });
    await expect(fail('b'.repeat(301)).run({ fn: 'apiX', params: [] })).rejects.toMatchObject({
      code: 'UPSTREAM_FAILED',
      message: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.',
    });
    await expect(fail(42).run({ fn: 'apiX', params: [] })).rejects.toMatchObject({ code: 'UPSTREAM_FAILED', message: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.' });
  });

  it.each([
    ['no result', { ok: true, data: {} }],
    ['no data', { ok: true }],
    ['an unknown code', { ok: false, error: { code: 'BOOM', message: 'chi tiết nội bộ' } }],
    ['a string', 'ok'],
  ])('treats %s as an upstream failure without any text from TalentHub', async (_name, answer) => {
    const t = build(() => answer);
    await expect(t.run({ fn: 'apiX', params: [] })).rejects.toMatchObject({
      code: 'UPSTREAM_FAILED',
      message: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.',
    });
  });

  it('keeps a null result, and never caches: the same action twice asks TalentHub twice', async () => {
    let asked = 0;
    const t = build((fn) => (fn === 'mcp_action' ? (asked++, ok(null)) : ok(null)));
    expect((await t.run({ fn: 'apiX', params: [] })).meta).toEqual({ 'sapp/talenthub-action': { result: null } });
    await t.run({ fn: 'apiX', params: [] });
    expect(asked).toBe(2);
  });

  it('runs on the action client when there is one, and leaves the other tools on the normal one', async () => {
    const t = build(() => ({ ok: true, data: { items: [] } }), { actionAnswer: () => ok(1) });
    await t.run({ fn: 'apiX', params: [] });
    const pending = t.c.tools.find((x) => x.name === 'talenthub_pending_approvals') as ToolDefinition;
    await pending.handler({}, CTX);
    expect(t.calls.map((c) => `${c.client}:${c.fn}`)).toEqual(['action:mcp_action', 'normal:mcp_pendingApprovals']);
  });
});

describe('the token that lets only the page act', () => {
  const GOOD = { fn: 'apiX', params: [] };
  const swap = (token: string, change: (mac: string) => string) => `${token.split('.')[0]}.${change(token.split('.')[1]!)}`;

  it('is given to the card in _meta only, never in the text or the structured content', async () => {
    const t = build(() => ok(1));
    const open = t.c.tools.find((x) => x.name === 'talenthub_open_page') as ToolDefinition;
    const result = await open.handler({}, CTX);
    const token = await t.tokenFor('hm.one@sapp.edu.vn');
    expect(token).toMatch(/^[0-9]+\.[0-9a-f]{8}\.[0-9a-f]{64}$/);
    expect(`${result.text}${JSON.stringify(result.data)}`).not.toMatch(/[0-9a-f]{64}/);
  });

  it('is refused when it is missing, and TalentHub is not asked', async () => {
    const t = build(() => ok(1));
    await expect(t.run(GOOD, 'hm.one@sapp.edu.vn', null)).rejects.toThrow();  // the strict schema: no token field, refused before the handler
    // A direct call by name, as a model would make it: no token field at all is refused by the schema, an empty one by the check.
    await expect(t.run(GOOD, 'hm.one@sapp.edu.vn', '')).rejects.toMatchObject({ code: 'NO_PERMISSION' });
    expect(t.calls).toEqual([]);
  });

  it('is refused when it was minted for another user', async () => {
    const t = build(() => ok(1));
    const other = await t.tokenFor('ta.one@sapp.edu.vn');
    await expect(t.run(GOOD, 'hm.one@sapp.edu.vn', other)).rejects.toMatchObject({ code: 'NO_PERMISSION' });
    expect(t.calls).toEqual([]);
  });

  it('is refused as no permission when changed or malformed, and with the reopen-the-page message when from another key', async () => {
    const t = build(() => ok(1));
    const other = build(() => ok(1));
    const mine = await t.tokenFor('hm.one@sapp.edu.vn');
    const foreign = await other.tokenFor('hm.one@sapp.edu.vn');
    const [expiry, id, mac] = mine.split('.') as [string, string, string];
    const later = `${Number(expiry) + 1}.${id}.${mac}`;
    for (const bad of [swap(mine, (m) => m.replace(/.$/, m.endsWith('0') ? '1' : '0')), later, 'abc', `${mine} `, mine.toUpperCase()]) {
      await expect(t.run(GOOD, 'hm.one@sapp.edu.vn', bad)).rejects.toMatchObject({ code: 'NO_PERMISSION', message: 'Bạn không có quyền thực hiện việc này.' });
    }
    // A token of a key this process does not have (a restart): the person is told to reopen, not that rights are gone.
    await expect(t.run(GOOD, 'hm.one@sapp.edu.vn', foreign)).rejects.toMatchObject({ code: 'NO_PERMISSION', message: 'Trang đã hết hạn, hãy mở lại trang.' });
    expect(t.calls).toEqual([]);
  });

  it('works for 30 minutes and not a millisecond longer', async () => {
    const t = build(() => ok(1));
    const token = await t.tokenFor('hm.one@sapp.edu.vn');
    t.clock.t += 30 * 60 * 1000 - 1;
    await t.run(GOOD, 'hm.one@sapp.edu.vn', token);
    expect(t.calls).toHaveLength(1);
    t.clock.t += 1;
    await expect(t.run(GOOD, 'hm.one@sapp.edu.vn', token)).rejects.toMatchObject({ code: 'NO_PERMISSION', message: 'Trang đã hết hạn, hãy mở lại trang.' });
  });

  it('keeps another user\'s expired token as no permission, so it does not say whose it was', async () => {
    const t = build(() => ok(1));
    const other = await t.tokenFor('ta.one@sapp.edu.vn');
    t.clock.t += 31 * 60 * 1000;
    await expect(t.run(GOOD, 'hm.one@sapp.edu.vn', other)).rejects.toMatchObject({ message: 'Bạn không có quyền thực hiện việc này.' });
  });

  it('stops working for a token minted before a second configure(), which makes a new key', async () => {
    const c = configurableTalentHubConnector(() => ({ run: async (fn) => (fn === 'mcp_renderPage' ? { ok: true, data: { html: '<p>x</p>' } } : ok(1)) }));
    const env = { TALENTHUB_DEPLOYMENT_ID: 'dep-1', TALENTHUB_WEB_URL: WEB, GOOGLE_OAUTH_CLIENT_ID: 'cid', GOOGLE_OAUTH_CLIENT_SECRET: 'secret', GOOGLE_OAUTH_REFRESH_TOKEN: 'refresh', TALENTHUB_PAGE_TRIAL: 'true' };
    const find = (name: string) => c.tools.find((x) => x.name === name) as ToolDefinition;
    c.configure!(env);
    const opened = await find('talenthub_open_page').handler({}, CTX);
    const token = (opened.meta as Record<string, { token: string }>)['sapp/talenthub-page']!.token;
    await find('talenthub_page_action').handler({ fn: 'apiX', params: [], token }, CTX);
    c.configure!(env);
    await expect(find('talenthub_page_action').handler({ fn: 'apiX', params: [], token }, CTX)).rejects.toMatchObject({ message: 'Trang đã hết hạn, hãy mở lại trang.' });
  });

  it('is required before the fn and the params are even looked at', async () => {
    const t = build(() => ok(1));
    await expect(t.run({ fn: 'deleteAll', params: [] }, 'hm.one@sapp.edu.vn', 'x')).rejects.toMatchObject({ code: 'NO_PERMISSION' });
  });
});

describe('the ACTION_FAILED code on the other TalentHub functions', () => {
  it('is still an upstream failure there', async () => {
    const t = build(() => ({ ok: false, error: { code: 'ACTION_FAILED', message: 'chi tiết nội bộ' } }));
    const pending = t.c.tools.find((x) => x.name === 'talenthub_pending_approvals') as ToolDefinition;
    await expect(pending.handler({}, CTX)).rejects.toMatchObject({ code: 'UPSTREAM_FAILED', message: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.' });
  });
});

describe('the trial switch for the action tool', () => {
  const settings = {
    TALENTHUB_DEPLOYMENT_ID: 'dep-1',
    TALENTHUB_WEB_URL: WEB,
    GOOGLE_OAUTH_CLIENT_ID: 'cid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'secret',
    GOOGLE_OAUTH_REFRESH_TOKEN: 'refresh',
  };

  it('is absent when the trial is off and present with the page tool when it is on', () => {
    const names = (c: { tools: readonly ToolDefinition[] }) => c.tools.map((t) => t.name);
    expect(names(build(() => ok(1), { pageTrial: false }).c)).not.toContain('talenthub_page_action');
    expect(names(build(() => ok(1), { pageTrial: true }).c)).toEqual(expect.arrayContaining(['talenthub_open_page', 'talenthub_page_action']));
    const c = configurableTalentHubConnector(() => ({ run: async () => ok(1) }));
    c.configure!(settings);
    expect(names(c)).not.toContain('talenthub_page_action');
    c.configure!({ ...settings, TALENTHUB_PAGE_TRIAL: 'true' });
    expect(names(c)).toContain('talenthub_page_action');
  });

  it('waits 120 s for an action and keeps the configured limit for everything else', async () => {
    const made: { timeoutMs?: number }[] = [];
    const used: string[] = [];
    const c = configurableTalentHubConnector((options) => {
      made.push(options);
      const label = `${options.timeoutMs}`;
      return {
        async run(fn) {
          used.push(`${label}:${fn}`);
          if (fn === 'mcp_renderPage') return { ok: true, data: { html: '<p>x</p>' } };
          return fn === 'mcp_action' ? ok(1) : { ok: true, data: { items: [] } };
        },
      };
    });
    c.configure!({ ...settings, TALENTHUB_PAGE_TRIAL: 'true', TALENTHUB_TIMEOUT_MS: '8000' });
    expect(made.map((m) => m.timeoutMs)).toEqual([8000, 120000]);
    const find = (name: string) => c.tools.find((t) => t.name === name) as ToolDefinition;
    const opened = await find('talenthub_open_page').handler({}, CTX);
    const token = (opened.meta as Record<string, { token: string }>)['sapp/talenthub-page']!.token;
    used.length = 0;
    await find('talenthub_page_action').handler({ fn: 'apiX', params: [], token }, CTX);
    await find('talenthub_pending_approvals').handler({}, CTX);
    expect(used).toEqual(['120000:mcp_action', '8000:mcp_pendingApprovals']);
  });
});

describe('the page with the shim', () => {
  const PAGE = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>x</title></head><body><script>run()</script></body></html>';
  const pageOf = async (html: string) => {
    const t = build((fn) => (fn === 'mcp_renderPage' ? { ok: true, data: { html } } : ok(1)));
    const open = t.c.tools.find((x) => x.name === 'talenthub_open_page') as ToolDefinition;
    const result = await open.handler({}, CTX);
    return (result.meta as Record<string, { html: string }>)['sapp/talenthub-page']!.html;
  };

  it('puts the shim in <head> right after a leading <meta charset>, before every script of the page', async () => {
    const html = await pageOf(PAGE);
    expect(html.startsWith('<!DOCTYPE html><html><head><meta charset="utf-8"><script>')).toBe(true);
    expect(html.indexOf('google')).toBeLessThan(html.indexOf('run()'));
    expect(withoutShim(html)).toBe(PAGE);
  });

  it('inserts it once, first, in a page with a doctype only, with no head, or with a head that has attributes', () => {
    expect(insertAtHead('<!doctype html><p>a</p>', '[S]')).toBe('<!doctype html>[S]<p>a</p>');
    expect(insertAtHead('<p>a</p>', '[S]')).toBe('[S]<p>a</p>');
    expect(insertAtHead('<html><head lang="vi"><title>t</title></head>', '[S]')).toBe('<html><head lang="vi">[S]<title>t</title></head>');
    expect(insertAtHead('<head><meta charset=utf-8><script>x</script>', '[S]')).toBe('<head><meta charset=utf-8>[S]<script>x</script>');
  });
});
