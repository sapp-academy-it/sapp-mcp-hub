import { HubError, type ToolDefinition } from '@sapp-mcp-hub/core';
import type { AppsScriptClient } from '@sapp-mcp-hub/google';
import { describe, expect, it } from 'vitest';
import { createTalentHubConnector } from '../src/index';

const WEB = 'https://talenthub.example/exec';
// 2026-12-24 10:00 in Asia/Ho_Chi_Minh.
const NOW = Date.parse('2026-12-24T03:00:00Z');

const JOB = {
  ma_job: 'JOB-THU-BCS-01',
  ten_vi_tri: 'Chuyên viên tư vấn',
  khoi: 'Kinh doanh',
  cap_bac: 'Chuyên viên',
  so_luong: '2',
  ta_phu_trach: 'Trần Thị B, ta.two@sapp.edu.vn',
  ngay_mo: '01/12/2026',
  han_tuyen: '27/12/2026',
  sla_ngay: '30',
  trang_thai: 'Mở',
  che_do_hien_thi: 'Công khai',
  link_jd: 'https://docs.google.com/document/d/x',
  // Fields TalentHub must never send here; if it does, they must not reach the model.
  ung_vien: 'Nguyễn Văn A',
  sdt: '0901234567',
};

function build(result: (fn: string, params: unknown[]) => unknown) {
  const calls: { client: string; fn: string; params: unknown[] }[] = [];
  const client = (name: string): AppsScriptClient => ({
    async run(fn, params) {
      calls.push({ client: name, fn, params });
      return result(fn, params);
    },
  });
  const c = createTalentHubConnector({ client: client('normal'), actionClient: client('action'), webUrl: WEB, pageTrial: true, now: () => NOW });
  const tool = (name: string) => c.tools.find((t) => t.name === name) as ToolDefinition;
  const call = (name: string, args: unknown, email = 'ta.lead@sapp.edu.vn') =>
    tool(name).handler(tool(name).inputSchema.parse(args), { identity: { email }, connectorId: 'talenthub' });
  return { calls, tool, call };
}

const ok = (result: unknown) => ({ ok: true, data: { result } });

describe('talenthub_jobs', () => {
  it('runs apiDanhSachJob through mcp_action on the action client, as the signed-in person, with no params', async () => {
    const t = build(() => ok([JOB]));
    await t.call('talenthub_jobs', {}, 'hm.one@sapp.edu.vn');
    expect(t.calls).toEqual([
      { client: 'action', fn: 'mcp_action', params: [{ version: 1, caller: 'hm.one@sapp.edu.vn', args: { fn: 'apiDanhSachJob', params: [] } }] },
    ]);
  });

  it('gives the model the named fields only: no candidate data, no JD link, no email of a TA', async () => {
    const t = build(() => ok([JOB]));
    const result = await t.call('talenthub_jobs', {});
    expect(result.data).toEqual({
      today: '2026-12-24',
      jobs: [
        {
          jobId: 'JOB-THU-BCS-01',
          title: 'Chuyên viên tư vấn',
          division: 'Kinh doanh',
          level: 'Chuyên viên',
          headcount: 2,
          status: 'Mở',
          openedOn: '2026-12-01',
          dueOn: '2026-12-27',
          daysLeft: 3,
          slaDays: 30,
          ta: 'Trần Thị B',
        },
      ],
    });
    expect(result.text).not.toMatch(/Nguyễn Văn A|0901234567|docs\.google|@sapp\.edu\.vn|Công khai/);
  });

  it('gives null for empty or malformed values instead of failing', async () => {
    const t = build(() => ok([{ ma_job: 'J1', so_luong: '', ngay_mo: '31/02/2026', han_tuyen: '', ta_phu_trach: 'a@sapp.edu.vn', sla_ngay: 'abc' }]));
    const result = await t.call('talenthub_jobs', {});
    expect((result.data as { jobs: unknown[] }).jobs).toEqual([
      { jobId: 'J1', title: null, division: null, level: null, headcount: null, status: null, openedOn: null, dueOn: null, daysLeft: null, slaDays: null, ta: null },
    ]);
  });

  it('filters by status and division without regard to case, in the hub', async () => {
    const t = build(() =>
      ok([
        { ...JOB, ma_job: 'A', khoi: 'Kinh doanh', trang_thai: 'Mở' },
        { ...JOB, ma_job: 'B', khoi: 'Vận hành', trang_thai: 'Mở' },
        { ...JOB, ma_job: 'C', khoi: 'Kinh doanh', trang_thai: 'Tạm dừng' },
        { ...JOB, ma_job: 'D', khoi: 'Kinh doanh', trang_thai: 'Nháp' },
      ]),
    );
    const ids = async (args: unknown) => ((await t.call('talenthub_jobs', args)).data as { jobs: { jobId: string }[] }).jobs.map((j) => j.jobId);
    expect(await ids({ status: 'mở' })).toEqual(['A', 'B']);
    expect(await ids({ status: 'tạm dừng' })).toEqual(['C']);
    expect(await ids({ division: 'kinh doanh' })).toEqual(['A', 'C', 'D']);
    // The labels of TalentHub's screen for the stored "Mở" and "Nháp".
    expect(await ids({ status: 'Đang tuyển' })).toEqual(['A', 'B']);
    expect(await ids({ status: 'Bản nháp' })).toEqual(['D']);
    expect(await ids({ status: 'Đang tuyển', division: 'Vận hành' })).toEqual(['B']);
  });

  it('keeps for dueWithinDays only open jobs past due or due within the days, by the Vietnam day', async () => {
    const t = build(() =>
      ok([
        { ...JOB, ma_job: 'PAST', han_tuyen: '20/12/2026' },
        { ...JOB, ma_job: 'TODAY', han_tuyen: '24/12/2026' },
        { ...JOB, ma_job: 'IN7', han_tuyen: '31/12/2026' },
        { ...JOB, ma_job: 'IN8', han_tuyen: '01/01/2027' },
        { ...JOB, ma_job: 'CLOSED', han_tuyen: '20/12/2026', trang_thai: 'Đóng' },
        { ...JOB, ma_job: 'CANCELLED', han_tuyen: '20/12/2026', trang_thai: 'Hủy' },
        { ...JOB, ma_job: 'PAUSED', han_tuyen: '20/12/2026', trang_thai: 'Tạm dừng' },
        { ...JOB, ma_job: 'DRAFT', han_tuyen: '20/12/2026', trang_thai: 'Nháp' },
        { ...JOB, ma_job: 'NODATE', han_tuyen: '' },
      ]),
    );
    const result = await t.call('talenthub_jobs', { dueWithinDays: 7 });
    expect((result.data as { jobs: { jobId: string; daysLeft: number }[] }).jobs.map((j) => [j.jobId, j.daysLeft])).toEqual([
      ['PAST', -4],
      ['TODAY', 0],
      ['IN7', 7],
    ]);
  });

  it('gives at most 200 jobs and says how many more there are', async () => {
    const t = build(() => ok(Array.from({ length: 250 }, (_, i) => ({ ...JOB, ma_job: `J${i}` }))));
    const data = (await t.call('talenthub_jobs', {})).data as { jobs: unknown[]; more: number };
    expect(data.jobs).toHaveLength(200);
    expect(data.more).toBe(50);
  });

  it.each([{ fn: 'apiXoaTin' }, { token: 'x' }, { caller: 'boss@sapp.edu.vn' }, { params: [] }, { dueWithinDays: 61 }, { status: '' }])(
    'refuses the argument %j before asking TalentHub',
    (args) => {
      const t = build(() => ok([]));
      expect(t.tool('talenthub_jobs').inputSchema.safeParse(args).success).toBe(false);
      expect(t.calls).toEqual([]);
    },
  );

  it('treats an answer that is not a list as a failure of TalentHub', async () => {
    const t = build(() => ok({ jobs: [] }));
    await expect(t.call('talenthub_jobs', {})).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
  });

  it('gives the hub\'s own text naming both causes, not TalentHub\'s ACTION_FAILED message meant for the page', async () => {
    const t = build(() => ({ ok: false, error: { code: 'ACTION_FAILED', message: 'Bạn không có quyền xem màn Báo cáo (sheet job)' } }));
    await expect(t.call('talenthub_jobs', {})).rejects.toMatchObject({
      code: 'UPSTREAM_FAILED',
      message: 'TalentHub không trả được dữ liệu này: có thể tài khoản của bạn chưa có quyền xem phần này, hoặc TalentHub đang lỗi.',
    });
    await expect(t.call('talenthub_report', {})).rejects.toMatchObject({
      message: 'TalentHub không trả được dữ liệu này: có thể tài khoản của bạn chưa có quyền xem phần này, hoặc TalentHub đang lỗi.',
    });
  });

  it('keeps the plain failure text when TalentHub cannot be reached at all', async () => {
    // The Apps Script client reports a network or token failure as UPSTREAM_FAILED (packages/google).
    const t = build(() => {
      throw new HubError('UPSTREAM_FAILED');
    });
    await expect(t.call('talenthub_jobs', {})).rejects.toMatchObject({ message: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.' });
  });

  it.each(['NO_PERMISSION', 'NOT_FOUND'])('passes TalentHub\'s %s on as the hub error of that code', async (code) => {
    const t = build(() => ({ ok: false, error: { code } }));
    await expect(t.call('talenthub_jobs', {})).rejects.toMatchObject({ code });
  });

  it('asks TalentHub once per call, for each person: nothing is shared between two people', async () => {
    const t = build(() => ok([]));
    await Promise.all([t.call('talenthub_jobs', {}, 'a@sapp.edu.vn'), t.call('talenthub_jobs', {}, 'b@sapp.edu.vn')]);
    expect(t.calls.map((c) => (c.params[0] as { caller: string }).caller).sort()).toEqual(['a@sapp.edu.vn', 'b@sapp.edu.vn']);
  });
});

const REPORT = {
  ky: { tu: '2026-12-01', den: '2026-12-24' },
  the: { nhuCau: 10, done: 4, dang: 6, fill: 40, onTime: 75, ttf: 21, ttfTruoc: null, onb: 3, secret: 'x' },
  tgJob: [{ ma: 'J1', ten: 'Chuyên viên', ngay: 18, chot: true, kyTruoc: 20, sla: 30 }],
  tgNguon: [{ nguon: 'TopCV', ngay: 20, onb: 2, onbPct: 67, cvOffer: 10, cv: 30, offer: 3, offerPct: 60 }],
  tgCap: [{ cap: 'Chuyên viên', ngay: 21, soJob: 5 }],
  // As apiBaoCao sends it: `qua` is the list of the late cases, each naming a candidate by id.
  sla: [
    { buoc: 'Lọc CV', pct: 80, tong: 10, qua: [{ uv: 'UV-0001', job: 'J1', gioQua: 5, ta: 'Trần Thị B', hm: 'Lê C' }, { uv: 'UV-0002', job: 'J1', gioQua: 9, ta: '', hm: '' }] },
    { buoc: 'Offer', pct: null, tong: 0, qua: [] },
    { buoc: 'Hired', pct: null, tong: 0 },
  ],
  jobQuaHan: [{ pb: 'Kinh doanh', so: 2 }],
  qhLoai: { ft: 2, pt: 0 },
  soTuyenTA: [
    { ta: 'ta.one@sapp.edu.vn', ten: 'Trần Thị B', nv: 3, gv: 0 },
    { ta: 'ta.two@sapp.edu.vn', ten: 'ta.two@sapp.edu.vn', nv: 1, gv: 0 },
  ],
  pheu: [['Ứng tuyển', 30], ['Onboard', 3]],
  loc: { pb: ['Kinh doanh'], cap: ['Chuyên viên'], ta: [{ email: 'ta.one@sapp.edu.vn', ten: 'Trần Thị B' }] },
  ghiChu: 'Chưa trừ ngày On-hold.',
  ungVien: [{ ten: 'Nguyễn Văn A' }],
};

describe('talenthub_report', () => {
  it('runs apiBaoCao for this month by default, through mcp_action on the action client', async () => {
    const t = build(() => ok(REPORT));
    await t.call('talenthub_report', {});
    expect(t.calls).toEqual([
      {
        client: 'action',
        fn: 'mcp_action',
        params: [{ version: 1, caller: 'ta.lead@sapp.edu.vn', args: { fn: 'apiBaoCao', params: ['thang', '', '', {}] } }],
      },
    ]);
  });

  it('passes a from/to period on as TalentHub\'s "tuy" period', async () => {
    const t = build(() => ok(REPORT));
    await t.call('talenthub_report', { period: 'tuy', from: '2026-11-01', to: '2026-11-30' });
    expect((t.calls[0]!.params[0] as { args: unknown }).args).toEqual({ fn: 'apiBaoCao', params: ['tuy', '2026-11-01', '2026-11-30', {}] });
  });

  it('gives the model the named figures only: staff by name, no email, no candidate, no filter lists', async () => {
    const t = build(() => ok(REPORT));
    const result = await t.call('talenthub_report', { period: 'quy' });
    expect(result.data).toEqual({
      period: { from: '2026-12-01', to: '2026-12-24' },
      headline: {
        nhuCau: 10, mo: null, dong: null, done: 4, dang: 6, fill: 40, onb: 3, cho: null, showUp: null, suDen: null, suTong: null,
        onTime: 75, ontime: null, overdue: null, chuaHan: null, khongSla: null, quaHanTrong: null, ttf: 21, ttfTruoc: null, acc: null, phanHoi: null,
      },
      timeToFillByJob: { items: [{ jobId: 'J1', title: 'Chuyên viên', days: 18, filled: true, slaDays: 30 }], more: 0 },
      bySource: { items: [{ source: 'TopCV', daysToFill: 20, onboarded: 2, onboardedPct: 67, cv: 30, offers: 3, offerPct: 60, cvToOfferPct: 10 }], more: 0 },
      byLevel: { items: [{ level: 'Chuyên viên', daysToFill: 21, jobs: 5 }], more: 0 },
      slaBySteps: {
        items: [
          { step: 'Lọc CV', onTimePct: 80, total: 10, late: 2 },
          { step: 'Offer', onTimePct: null, total: 0, late: 0 },
          { step: 'Hired', onTimePct: null, total: 0, late: null },
        ],
        more: 0,
      },
      overdueByDivision: { items: [{ division: 'Kinh doanh', jobs: 2 }], more: 0 },
      overdueByType: { fullTime: 2, partTime: 0 },
      funnel: { items: [{ stage: 'Ứng tuyển', count: 30 }, { stage: 'Onboard', count: 3 }], more: 0 },
      hiresByTa: { items: [{ ta: 'Trần Thị B', hires: 3 }, { ta: null, hires: 1 }], more: 0 },
      note: 'Chưa trừ ngày On-hold.',
    });
    expect(result.text).not.toMatch(/@|Nguyễn Văn A|secret|UV-000/);
  });

  it('keeps nulls where a period has no data', async () => {
    const t = build(() => ok({ ky: { tu: '2026-12-01', den: '2026-12-24' }, the: { ttf: null, fill: null } }));
    const data = (await t.call('talenthub_report', {})).data as { headline: Record<string, unknown>; funnel: unknown };
    expect([data.headline.ttf, data.headline.fill, data.funnel]).toEqual([null, null, { items: [], more: 0 }]);
  });

  it.each([
    [{ period: 'tuy' }],
    [{ period: 'tuy', from: '2026-11-01' }],
    [{ period: 'tuy', from: '2026-12-01', to: '2026-11-01' }],
    [{ period: 'tuy', from: '2026-02-30', to: '2026-03-01' }],
    [{ period: 'tuy', from: '01/11/2026', to: '30/11/2026' }],
    [{ period: 'tuan' }],
    [{ fn: 'apiTimUv' }],
    [{ period: 'thang', from: '2026-11-01', to: '2026-11-30' }],
    [{ period: 'quy', from: '2026-11-01' }],
    [{ period: 'tuy', from: '1900-01-01', to: '2026-11-30' }],
    [{ period: 'tuy', from: '2026-11-01', to: '2999-12-31' }],
  ])('refuses %j before asking TalentHub', (args) => {
    const t = build(() => ok(REPORT));
    expect(t.tool('talenthub_report').inputSchema.safeParse(args).success).toBe(false);
    expect(t.calls).toEqual([]);
  });

  it('gives at most 200 rows of a report list and says how many more there are', async () => {
    const t = build(() => ok({ ...REPORT, tgNguon: Array.from({ length: 230 }, (_, i) => ({ nguon: `N${i}`, ngay: 1 })) }));
    const data = (await t.call('talenthub_report', {})).data as { bySource: { items: unknown[]; more: number } };
    expect([data.bySource.items.length, data.bySource.more]).toEqual([200, 30]);
  });

  it('treats an answer that is not an object as a failure of TalentHub', async () => {
    const t = build(() => ok([1, 2]));
    await expect(t.call('talenthub_report', {})).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
  });
});
