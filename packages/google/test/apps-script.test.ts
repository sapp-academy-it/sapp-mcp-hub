import { HubError } from '@sapp-mcp-hub/core';
import { describe, expect, it } from 'vitest';
import { appsScriptClient, type AppsScriptClientOptions } from '../src/index';

const TOKEN_URL = 'https://token.test/token';
const API = 'https://script.test/v1/scripts';
const RUN_URL = `${API}/dep-123:run`;

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function fakeGoogle(handlers: { token?: Handler; run?: Handler }) {
  const calls: { url: string; init: RequestInit }[] = [];
  let tokens = 0;
  const fake: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === TOKEN_URL) {
      tokens += 1;
      return handlers.token ? handlers.token(url, init) : json(200, { access_token: `tok-${tokens}`, expires_in: 3600 });
    }
    if (url === RUN_URL) {
      return handlers.run
        ? handlers.run(url, init)
        : json(200, { done: true, response: { '@type': 'x', result: { ok: true, data: 1 } } });
    }
    return json(404, {});
  };
  return { fake, calls, runCalls: () => calls.filter((c) => c.url === RUN_URL), tokenCalls: () => calls.filter((c) => c.url === TOKEN_URL) };
}

function client(fetchImpl: typeof fetch, extra: Partial<AppsScriptClientOptions> = {}) {
  return appsScriptClient({
    deploymentId: 'dep-123',
    clientId: 'cid',
    clientSecret: 'secret',
    refreshToken: 'refresh',
    fetch: fetchImpl,
    tokenUrl: TOKEN_URL,
    apiBase: API,
    ...extra,
  });
}

async function expectUpstream(promise: Promise<unknown>) {
  await expect(promise).rejects.toBeInstanceOf(HubError);
  await expect(promise).rejects.toMatchObject({ code: 'UPSTREAM_FAILED', message: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.' });
}

describe('appsScriptClient', () => {
  it('posts the function and parameters to the deployment with a bearer token and returns the result', async () => {
    const g = fakeGoogle({});
    const result = await client(g.fake, { devMode: true }).run('mcp_listJobs', [{ version: 1, caller: 'a@sapp.edu.vn', args: {} }]);
    expect(result).toEqual({ ok: true, data: 1 });
    const [run] = g.runCalls();
    expect(run!.init.method).toBe('POST');
    expect((run!.init.headers as Record<string, string>).authorization).toBe('Bearer tok-1');
    expect(JSON.parse(String(run!.init.body))).toEqual({
      function: 'mcp_listJobs',
      parameters: [{ version: 1, caller: 'a@sapp.edu.vn', args: {} }],
      devMode: true,
    });
    const token = new URLSearchParams(String(g.tokenCalls()[0]!.init.body));
    expect(Object.fromEntries(token)).toEqual({
      grant_type: 'refresh_token',
      client_id: 'cid',
      client_secret: 'secret',
      refresh_token: 'refresh',
    });
  });

  it('reuses a token until it has less than 7 minutes left, then refreshes it', async () => {
    let now = 0;
    const g = fakeGoogle({});
    const c = client(g.fake, { now: () => now });
    await c.run('f', []);
    now = (3600 - 7 * 60 - 1) * 1000;
    await c.run('f', []);
    expect(g.tokenCalls()).toHaveLength(1);
    now = (3600 - 7 * 60) * 1000;
    await c.run('f', []);
    expect(g.tokenCalls()).toHaveLength(2);
  });

  it('refreshes the token once when two calls need it at the same time', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const g = fakeGoogle({
      token: async () => {
        await gate;
        return json(200, { access_token: 'shared', expires_in: 3600 });
      },
    });
    const c = client(g.fake);
    const both = Promise.all([c.run('f', []), c.run('g', [])]);
    release();
    await both;
    expect(g.tokenCalls()).toHaveLength(1);
    expect(g.runCalls().map((r) => (r.init.headers as Record<string, string>).authorization)).toEqual([
      'Bearer shared',
      'Bearer shared',
    ]);
  });

  it('gets a new token and retries once when the API answers 401', async () => {
    let runs = 0;
    const g = fakeGoogle({
      run: () => (++runs === 1 ? json(401, {}) : json(200, { done: true, response: { result: 'second' } })),
    });
    await expect(client(g.fake).run('f', [])).resolves.toBe('second');
    expect(g.tokenCalls()).toHaveLength(2);
  });

  it('fails as UPSTREAM_FAILED when 401 repeats after the retry', async () => {
    const g = fakeGoogle({ run: () => json(401, {}) });
    await expectUpstream(client(g.fake).run('f', []));
    expect(g.runCalls()).toHaveLength(2);
  });

  it.each([403, 404, 429, 500, 503])('fails as UPSTREAM_FAILED when the API answers %i', async (status) => {
    const g = fakeGoogle({ run: () => json(status, { error: { message: 'candidate 0901234567' } }) });
    await expectUpstream(client(g.fake).run('f', []));
  });

  it('fails as UPSTREAM_FAILED without the script message when the script throws', async () => {
    const g = fakeGoogle({
      run: () =>
        json(200, {
          done: true,
          error: { code: 3, message: 'ScriptError', details: [{ errorMessage: 'Không tìm thấy ứng viên 0901234567', errorType: 'Error' }] },
        }),
    });
    const promise = client(g.fake).run('f', []);
    await expectUpstream(promise);
    await expect(promise).rejects.not.toThrow(/0901234567/);
  });

  it.each([
    ['a body that is not JSON', () => new Response('<html>', { status: 200 })],
    ['done false', () => json(200, { done: false })],
    ['no response field', () => json(200, { done: true })],
  ])('fails as UPSTREAM_FAILED on %s', async (_label, run) => {
    await expectUpstream(client(fakeGoogle({ run }).fake).run('f', []));
  });

  it.each([
    ['the token endpoint refuses', () => json(400, { error: 'invalid_grant' })],
    ['the token reply has no access token', () => json(200, { expires_in: 3600 })],
  ])('fails as UPSTREAM_FAILED when %s, and calls no function', async (_label, token) => {
    const g = fakeGoogle({ token });
    await expectUpstream(client(g.fake).run('f', []));
    expect(g.runCalls()).toHaveLength(0);
  });

  it('fails as UPSTREAM_FAILED when the call exceeds the time limit instead of hanging', async () => {
    const hanging: typeof fetch = (input, init) =>
      String(input) === TOKEN_URL
        ? Promise.resolve(json(200, { access_token: 't', expires_in: 3600 }))
        : new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    const started = Date.now();
    await expectUpstream(client(hanging, { timeoutMs: 100 }).run('f', []));
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('keeps one deadline for the whole call, including the retry after a 401', async () => {
    let runs = 0;
    const slow: typeof fetch = (input, init) => {
      if (String(input) === TOKEN_URL) return Promise.resolve(json(200, { access_token: 't', expires_in: 3600 }));
      runs += 1;
      if (runs === 1) return new Promise((resolve) => setTimeout(() => resolve(json(401, {})), 300));
      return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    };
    const started = Date.now();
    await expectUpstream(client(slow, { timeoutMs: 400 }).run('f', []));
    expect(runs).toBe(2);
    expect(Date.now() - started).toBeLessThan(600);
  });

  it('stops waiting for a token refresh at the call deadline', async () => {
    const stuckToken: typeof fetch = (input) =>
      String(input) === TOKEN_URL
        ? new Promise((resolve) => setTimeout(() => resolve(json(200, { access_token: 't', expires_in: 3600 })), 1000))
        : Promise.resolve(json(200, { done: true, response: { result: 1 } }));
    const started = Date.now();
    await expectUpstream(client(stuckToken, { timeoutMs: 200 }).run('f', []));
    expect(Date.now() - started).toBeLessThan(600);
  });

  it('lets the next call refresh again after a shared refresh failed', async () => {
    let tokenCalls = 0;
    const g = fakeGoogle({
      token: () => (++tokenCalls === 1 ? json(500, {}) : json(200, { access_token: 'ok', expires_in: 3600 })),
    });
    const c = client(g.fake);
    await Promise.all([expectUpstream(c.run('f', [])), expectUpstream(c.run('g', []))]);
    expect(tokenCalls).toBe(1);
    await expect(c.run('h', [])).resolves.toEqual({ ok: true, data: 1 });
    expect(tokenCalls).toBe(2);
  });
});
