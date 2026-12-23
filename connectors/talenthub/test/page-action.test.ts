import type { ToolDefinition } from '@sapp-mcp-hub/core';
import type { AppsScriptClient } from '@sapp-mcp-hub/google';
import { describe, expect, it } from 'vitest';
import { insertAtHead } from '../src/apps';
import { configurableTalentHubConnector, createTalentHubConnector } from '../src/index';
import { withoutShim } from './shim-helpers';

const WEB = 'https://talenthub.example/exec';
const CTX = { identity: { email: 'hm.one@sapp.edu.vn' }, connectorId: 'talenthub' };

function build(answer: (fn: string, params: unknown[]) => unknown, opts: { pageTrial?: boolean; actionAnswer?: typeof answer } = {}) {
  const calls: { client: string; fn: string; params: unknown[] }[] = [];
  const clientOf = (name: string, run: typeof answer): AppsScriptClient => ({
    async run(fn, params) {
      calls.push({ client: name, fn, params });
      return run(fn, params);
    },
  });
  const c = createTalentHubConnector({
    client: clientOf('normal', answer),
    actionClient: opts.actionAnswer ? clientOf('action', opts.actionAnswer) : undefined,
    webUrl: WEB,
    cacheMs: 60_000,
    pageTrial: opts.pageTrial ?? true,
    now: () => 0,
  });
  const tool = c.tools.find((t) => t.name === 'talenthub_page_action') as ToolDefinition;
  const run = (args: unknown, email = 'hm.one@sapp.edu.vn') =>
    tool.handler(tool.inputSchema.parse(args), { identity: { email }, connectorId: 'talenthub' });
  return { c, calls, tool, run };
}

const ok = (result: unknown) => ({ ok: true, data: { result } });

describe('talenthub_page_action', () => {
  it('asks mcp_action with the signed-in email as caller, the function and its params, and returns the result', async () => {
    const t = build(() => ok({ saved: 3, ten: 'Nguyễn Văn A' }));
    const answer = await t.run({ fn: 'apiLuuDon', params: [{ id: 7 }, 'x'] }, 'ta.lead@sapp.edu.vn');
    expect(t.calls).toEqual([
      { client: 'normal', fn: 'mcp_action', params: [{ version: 1, caller: 'ta.lead@sapp.edu.vn', args: { fn: 'apiLuuDon', params: [{ id: 7 }, 'x'] } }] },
    ]);
    expect(answer.data).toEqual({ result: { saved: 3, ten: 'Nguyễn Văn A' } });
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
    const t = build(() => ok(null));
    expect((await t.run({ fn: 'apiX', params: [] })).data).toEqual({ result: null });
    await t.run({ fn: 'apiX', params: [] });
    expect(t.calls).toHaveLength(2);
  });

  it('runs on the action client when there is one, and leaves the other tools on the normal one', async () => {
    const t = build(() => ({ ok: true, data: { items: [] } }), { actionAnswer: () => ok(1) });
    await t.run({ fn: 'apiX', params: [] });
    const pending = t.c.tools.find((x) => x.name === 'talenthub_pending_approvals') as ToolDefinition;
    await pending.handler({}, CTX);
    expect(t.calls.map((c) => `${c.client}:${c.fn}`)).toEqual(['action:mcp_action', 'normal:mcp_pendingApprovals']);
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
          return fn === 'mcp_action' ? ok(1) : { ok: true, data: { items: [] } };
        },
      };
    });
    c.configure!({ ...settings, TALENTHUB_PAGE_TRIAL: 'true', TALENTHUB_TIMEOUT_MS: '8000' });
    expect(made.map((m) => m.timeoutMs)).toEqual([8000, 120000]);
    const find = (name: string) => c.tools.find((t) => t.name === name) as ToolDefinition;
    await find('talenthub_page_action').handler({ fn: 'apiX', params: [] }, CTX);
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
