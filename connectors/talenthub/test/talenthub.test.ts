import { HubError, type ToolDefinition } from '@sapp-mcp-hub/core';
import type { AppsScriptClient } from '@sapp-mcp-hub/google';
import { describe, expect, it } from 'vitest';
import type { AppsScriptClientOptions } from '@sapp-mcp-hub/google';
import {
  configurableTalentHubConnector,
  createTalentHubConnector,
  readTalentHubSettings,
  talenthubConnector,
} from '../src/index';

const WEB = 'https://talenthub.example/exec';
const JOB = {
  jobId: 'JOB-THU-BCS-01',
  title: 'Chuyên viên tư vấn',
  division: 'Kinh doanh',
  level: 'Chuyên viên',
  headcount: 2,
  status: 'Đang tuyển',
  openedOn: '2026-12-01',
  dueOn: '2026-12-20',
  daysLeft: 3,
};

function fakeTalentHub(answer: (fn: string, params: unknown[]) => unknown) {
  const calls: { fn: string; params: unknown[] }[] = [];
  const client: AppsScriptClient = {
    async run(fn, params) {
      calls.push({ fn, params });
      return answer(fn, params);
    },
  };
  return { client, calls };
}

function connector(answer: (fn: string, params: unknown[]) => unknown, cacheMs = 0, now = () => 0) {
  const fake = fakeTalentHub(answer);
  const c = createTalentHubConnector({ client: fake.client, webUrl: WEB, cacheMs, now });
  const tool = (name: string) => c.tools.find((t) => t.name === name) as ToolDefinition;
  const call = (name: string, args: unknown, email = 'ta.lead@sapp.edu.vn') =>
    tool(name).handler(tool(name).inputSchema.parse(args), { identity: { email }, connectorId: 'talenthub' });
  return { ...fake, c, tool, call };
}

const ok = (data: unknown) => ({ ok: true, data });

describe('talenthub tools', () => {
  it('list_jobs sends the authenticated email and the filter to mcp_listJobs and adds the TalentHub link', async () => {
    const t = connector(() => ok({ jobs: [JOB] }));
    const result = await t.call('talenthub_list_jobs', { status: 'Đang tuyển' });
    expect(t.calls).toEqual([
      { fn: 'mcp_listJobs', params: [{ version: 1, caller: 'ta.lead@sapp.edu.vn', args: { status: 'Đang tuyển' } }] },
    ]);
    expect(result.data).toEqual({ jobs: [{ ...JOB, link: WEB }] });
  });

  it('job_overview returns the job and counts per stage, and no candidate list even if TalentHub sends one', async () => {
    const t = connector(() =>
      ok({
        job: JOB,
        stages: [{ stage: 'CV screening', applications: 5 }],
        candidates: [{ name: 'Nguyễn Văn A', phone: '0901234567' }],
      }),
    );
    const result = await t.call('talenthub_job_overview', { jobId: 'JOB-THU-BCS-01' });
    expect(result.data).toEqual({ job: { ...JOB, link: WEB }, stages: [{ stage: 'CV screening', applications: 5 }] });
    expect(result.text).not.toContain('0901234567');
  });

  it('drops fields the contract does not name, such as a phone number inside a job', async () => {
    const t = connector(() => ok({ jobs: [{ ...JOB, hmPhone: '0901234567', hmEmail: 'hm@sapp.edu.vn' }] }));
    const result = await t.call('talenthub_list_jobs', {});
    expect(result.data).toEqual({ jobs: [{ ...JOB, link: WEB }] });
    expect(result.text).not.toMatch(/0901234567|hm@sapp/);
  });

  it('overdue_jobs defaults to 7 days and passes the number on', async () => {
    const t = connector(() => ok({ jobs: [] }));
    await t.call('talenthub_overdue_jobs', {});
    await t.call('talenthub_overdue_jobs', { withinDays: 0 });
    expect(t.calls.map((c) => (c.params[0] as { args: unknown }).args)).toEqual([{ withinDays: 7 }, { withinDays: 0 }]);
  });

  it('pending_approvals returns the items for the caller', async () => {
    const item = { approvalId: 'D1', kind: 'Offer', jobId: null, title: 'Offer cho đơn X', createdAt: '2026-12-16T03:00:00Z' };
    const t = connector(() => ok({ items: [item] }));
    const result = await t.call('talenthub_pending_approvals', {}, 'hrm@sapp.edu.vn');
    expect((t.calls[0]!.params[0] as { caller: string }).caller).toBe('hrm@sapp.edu.vn');
    expect(result.data).toEqual({ items: [item], link: WEB });
  });

  it.each([
    ['NO_PERMISSION', 'Bạn không có quyền thực hiện việc này.'],
    ['NOT_FOUND', 'Không tìm thấy dữ liệu được yêu cầu.'],
    ['INVALID_INPUT', 'Thông tin gửi lên không hợp lệ.'],
  ])('turns TalentHub error %s into the hub message for it', async (code, message) => {
    const t = connector(() => ({ ok: false, error: { code, message: 'TalentHub text with 0901234567' } }));
    const promise = t.call('talenthub_list_jobs', {});
    await expect(promise).rejects.toBeInstanceOf(HubError);
    await expect(promise).rejects.toMatchObject({ code, message });
  });

  it.each([
    ['an unknown error code', { ok: false, error: { code: 'BOOM' } }],
    ['null', null],
    ['a string', 'done'],
    ['data of the wrong shape', { ok: true, data: { jobs: [{ jobId: 1 }] } }],
    ['no ok field', { data: { jobs: [] } }],
    ['a date in another format', { ok: true, data: { jobs: [{ ...JOB, dueOn: '20/12/2026' }] } }],
  ])('treats %s from TalentHub as UPSTREAM_FAILED', async (_label, answer) => {
    const t = connector(() => answer);
    await expect(t.call('talenthub_list_jobs', {})).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
  });

  it('serves a repeated read of the same user from the cache, and calls again for another user', async () => {
    let now = 0;
    const t = connector(() => ok({ jobs: [JOB] }), 30_000, () => now);
    await t.call('talenthub_list_jobs', {}, 'a@sapp.edu.vn');
    await t.call('talenthub_list_jobs', {}, 'a@sapp.edu.vn');
    await t.call('talenthub_list_jobs', {}, 'b@sapp.edu.vn');
    expect(t.calls.map((c) => (c.params[0] as { caller: string }).caller)).toEqual(['a@sapp.edu.vn', 'b@sapp.edu.vn']);
    now = 30_000;
    await t.call('talenthub_list_jobs', {}, 'a@sapp.edu.vn');
    expect(t.calls).toHaveLength(3);
  });

  it('does not cache a refusal, so the next call asks TalentHub again', async () => {
    let answer: unknown = { ok: false, error: { code: 'NO_PERMISSION' } };
    const t = connector(() => answer, 30_000);
    await expect(t.call('talenthub_list_jobs', {})).rejects.toMatchObject({ code: 'NO_PERMISSION' });
    answer = ok({ jobs: [] });
    await expect(t.call('talenthub_list_jobs', {})).resolves.toBeTruthy();
    expect(t.calls).toHaveLength(2);
  });
});

describe('contract limits at call time', () => {
  it('refuses arguments outside the contract with INVALID_INPUT before calling TalentHub, even if a tool let them through', async () => {
    const t = connector(() => ok({ jobs: [] }));
    const tool = t.tool('talenthub_overdue_jobs');
    const promise = tool.handler({ withinDays: 999 } as never, { identity: { email: 'a@sapp.edu.vn' }, connectorId: 'talenthub' });
    await expect(promise).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(t.calls).toEqual([]);
  });
});

describe('talenthub tool inputs', () => {
  const { tool } = connector(() => ok({ jobs: [] }));

  it.each([
    ['talenthub_list_jobs', { email: 'someone.else@sapp.edu.vn' }],
    ['talenthub_pending_approvals', { caller: 'someone.else@sapp.edu.vn' }],
    ['talenthub_job_overview', { jobId: '' }],
    ['talenthub_job_overview', { jobId: 'x'.repeat(41) }],
    ['talenthub_job_overview', { jobId: 'JOB/../1' }],
    ['talenthub_job_overview', { jobId: 'TIN-Đ1' }],
    ['talenthub_overdue_jobs', { withinDays: -1 }],
    ['talenthub_overdue_jobs', { withinDays: 61 }],
    ['talenthub_overdue_jobs', { withinDays: 1.5 }],
    ['talenthub_list_jobs', { status: '' }],
  ])('%s refuses %j before any call', (name, args) => {
    expect(tool(name).inputSchema.safeParse(args).success).toBe(false);
  });
});

describe('talenthub settings', () => {
  const full = {
    TALENTHUB_DEPLOYMENT_ID: 'dep',
    TALENTHUB_WEB_URL: 'https://script.google.com/a/macros/sapp.edu.vn/s/x/exec',
    GOOGLE_OAUTH_CLIENT_ID: 'cid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'secret-value',
    GOOGLE_OAUTH_REFRESH_TOKEN: 'refresh-value',
  };

  it('applies the defaults', () => {
    expect(readTalentHubSettings(full)).toMatchObject({
      TALENTHUB_DEV_MODE: 'false',
      TALENTHUB_TIMEOUT_MS: 30000,
      TALENTHUB_CACHE_SECONDS: 30,
    });
  });

  it('names every missing variable and none of the given values', () => {
    expect(() => readTalentHubSettings({ GOOGLE_OAUTH_CLIENT_SECRET: 'secret-value' })).toThrow(
      'missing or invalid: TALENTHUB_DEPLOYMENT_ID, TALENTHUB_WEB_URL, GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_REFRESH_TOKEN',
    );
  });

  it.each([
    ['TALENTHUB_WEB_URL', 'javascript:alert(1)'],
    ['TALENTHUB_CACHE_SECONDS', '-1'],
    ['TALENTHUB_TIMEOUT_MS', '10'],
    ['TALENTHUB_DEV_MODE', 'yes'],
  ])('refuses an invalid %s', (name, value) => {
    expect(() => readTalentHubSettings({ ...full, [name]: value })).toThrow(`missing or invalid: ${name}`);
  });

  it('the registered connector throws at configure time without settings', () => {
    expect(() => talenthubConnector.configure!({})).toThrow('missing or invalid: TALENTHUB_DEPLOYMENT_ID');
  });

  it('trims spaces around the web address instead of putting them into every link', () => {
    expect(readTalentHubSettings({ ...full, TALENTHUB_WEB_URL: '  https://x.example/exec ' }).TALENTHUB_WEB_URL).toBe(
      'https://x.example/exec',
    );
  });

  it('treats optional variables of spaces only as not set, instead of turning the cache off', () => {
    expect(readTalentHubSettings({ ...full, TALENTHUB_CACHE_SECONDS: '  ', TALENTHUB_TIMEOUT_MS: ' ' })).toMatchObject({
      TALENTHUB_CACHE_SECONDS: 30,
      TALENTHUB_TIMEOUT_MS: 30000,
    });
  });

  it('treats empty optional variables as not set, so the defaults apply', () => {
    expect(
      readTalentHubSettings({ ...full, TALENTHUB_CACHE_SECONDS: '', TALENTHUB_TIMEOUT_MS: '', TALENTHUB_DEV_MODE: '' }),
    ).toMatchObject({ TALENTHUB_CACHE_SECONDS: 30, TALENTHUB_TIMEOUT_MS: 30000, TALENTHUB_DEV_MODE: 'false' });
  });
});

describe('configurable talenthub connector', () => {
  const full = {
    TALENTHUB_DEPLOYMENT_ID: 'dep-1',
    TALENTHUB_WEB_URL: 'https://talenthub.example/exec',
    GOOGLE_OAUTH_CLIENT_ID: 'cid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'secret',
    GOOGLE_OAUTH_REFRESH_TOKEN: 'refresh',
    TALENTHUB_DEV_MODE: 'true',
    TALENTHUB_TIMEOUT_MS: '5000',
  };

  function build() {
    const made: AppsScriptClientOptions[] = [];
    const runs: unknown[][] = [];
    const c = configurableTalentHubConnector((options) => {
      made.push(options);
      return {
        async run(_fn, params) {
          runs.push(params);
          return { ok: true, data: { jobs: [JOB] } };
        },
      };
    });
    const list = c.tools.find((t) => t.name === 'talenthub_list_jobs') as ToolDefinition;
    const callList = () => list.handler({}, { identity: { email: 'ta.lead@sapp.edu.vn' }, connectorId: 'talenthub' });
    return { c, made, runs, callList };
  }

  it('builds its client from the settings and answers once configured', async () => {
    const t = build();
    t.c.configure!(full);
    expect(t.made).toEqual([
      { deploymentId: 'dep-1', clientId: 'cid', clientSecret: 'secret', refreshToken: 'refresh', devMode: true, timeoutMs: 5000 },
      // The client of page actions: the same account, but waits as long as the hub allows.
      { deploymentId: 'dep-1', clientId: 'cid', clientSecret: 'secret', refreshToken: 'refresh', devMode: true, timeoutMs: 120000 },
    ]);
    await expect(t.callList()).resolves.toMatchObject({ data: { jobs: [{ jobId: 'JOB-THU-BCS-01', link: 'https://talenthub.example/exec' }] } });
  });

  it('answers UPSTREAM_FAILED, not stale data, when a later configure fails', async () => {
    const t = build();
    t.c.configure!(full);
    expect(() => t.c.configure!({})).toThrow('missing or invalid');
    await expect(t.callList()).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
    expect(t.runs).toEqual([]);
  });

  it('keeps each connector instance separate', async () => {
    const configuredOne = build();
    const fresh = build();
    configuredOne.c.configure!(full);
    await expect(fresh.callList()).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
  });
});
