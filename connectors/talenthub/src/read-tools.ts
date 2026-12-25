// Read tools for the assistant: the job list and the recruiting report, through TalentHub's `mcp_action` with an api
// function fixed here. The answer is rebuilt from named fields only, so no candidate data and no email reaches the model.
import { defineTool, HubError, type ToolDefinition } from '@sapp-mcp-hub/core';
import { z } from 'zod';
import type { Call } from './index';

export const JOBS_TOOL = 'talenthub_jobs';
export const REPORT_TOOL = 'talenthub_report';

/** The api functions these tools run. The model never names one. */
export const JOBS_FN = 'apiDanhSachJob';
export const REPORT_FN = 'apiBaoCao';

/** At most this many rows of any list reach the model; the rest is counted. */
export const MAX_ROWS = 200;
const MAX_TEXT = 200;

/** The status TalentHub stores for a job that is recruiting; drafts, paused, closed and cancelled jobs have another. */
const OPEN_STATUS = 'Mở';

/** Labels of TalentHub's screen that differ from the stored status, in lower case. */
const STATUS_LABELS: ReadonlyMap<string, string> = new Map([
  ['đang tuyển', OPEN_STATUS],
  ['bản nháp', 'Nháp'],
]);

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/** A short text, or null: never an email, never longer than MAX_TEXT. */
function text(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const s = String(value).trim();
  if (!s || EMAIL.test(s)) return null;
  return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s;
}

/** Names of people, given by TalentHub as one comma-separated text: an entry that is an email is left out. */
function names(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const kept = value
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n && !EMAIL.test(n));
  return kept.length ? text(kept.join(', ')) : null;
}

function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** TalentHub writes dates as dd/MM/yyyy; the answer gives yyyy-mm-dd, or null. */
function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d) {
      return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }
  const iso = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && realDay(iso) ? iso : null;
}

/** A yyyy-mm-dd that names a day that exists (no 30 February). */
function realDay(iso: string): boolean {
  const t = Date.parse(`${iso}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === iso;
}

/** Today in Asia/Ho_Chi_Minh, as yyyy-mm-dd. */
function today(now: number): string {
  return new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function rows<T>(value: unknown, pick: (row: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(value)) return [];
  return value.filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r)).map(pick);
}

function capped<T>(list: T[]): { items: T[]; more: number } {
  return { items: list.slice(0, MAX_ROWS), more: Math.max(0, list.length - MAX_ROWS) };
}

/**
 * What the model gets when TalentHub's api function threw (ACTION_FAILED). Its own message was written for a person on
 * the page and is not passed on; the function throws both when the asker lacks the right and when TalentHub fails.
 */
export const READ_FAILED_MESSAGE =
  'TalentHub không trả được dữ liệu này: có thể tài khoản của bạn chưa có quyền xem phần này, hoặc TalentHub đang lỗi.';

/** Runs one fixed api function. ACTION_FAILED's message was written for a person on the page: the model gets the hub's own text. */
async function run(call: Call, fn: string, caller: string, params: unknown[]): Promise<unknown> {
  try {
    return (await call('mcp_action', caller, { fn, params })).result;
  } catch (err) {
    if (err instanceof HubError && err.code === 'UPSTREAM_FAILED') {
      // talentHubCaller gives ACTION_FAILED's message as the error message; any other failure carries the default text.
      throw new HubError('UPSTREAM_FAILED', err.message === new HubError('UPSTREAM_FAILED').message ? undefined : READ_FAILED_MESSAGE);
    }
    throw err;
  }
}

export function jobsTool(call: () => Call, now: () => number): ToolDefinition {
  return defineTool({
    name: JOBS_TOOL,
    title: 'Tin tuyển dụng',
    description:
      'Danh sách tin tuyển dụng trên TalentHub mà người hỏi được xem: mã tin, vị trí, khối, cấp bậc, số lượng, trạng thái, ngày mở, hạn tuyển (ngày mở + SLA), số ngày còn lại, SLA, TA phụ trách (tên). Lọc theo trạng thái, khối, hoặc tin đang mở đã quá hạn/sắp đến hạn trong N ngày. Không có dữ liệu ứng viên.',
    readOnly: true,
    inputSchema: z
      .object({
        status: z.string().trim().min(1).max(40).optional().describe('Trạng thái tin: "Mở" (đang tuyển), "Nháp", "Tạm dừng", "Đóng" hoặc "Hủy".'),
        division: z.string().trim().min(1).max(80).optional().describe('Khối của tin.'),
        dueWithinDays: z.number().int().min(0).max(60).optional().describe('Chỉ tin trạng thái Mở đã quá hạn hoặc đến hạn trong số ngày này.'),
      })
      .strict(),
    async handler(args, context) {
      const result = await run(call(), JOBS_FN, context.identity.email, []);
      if (!Array.isArray(result)) throw new HubError('UPSTREAM_FAILED');
      const day = today(now());
      let jobs = rows(result, (j) => {
        const dueOn = isoDate(j.han_tuyen);
        return {
          jobId: text(j.ma_job),
          title: text(j.ten_vi_tri),
          division: text(j.khoi),
          level: text(j.cap_bac),
          headcount: num(j.so_luong),
          status: text(j.trang_thai),
          openedOn: isoDate(j.ngay_mo),
          dueOn,
          daysLeft: dueOn ? daysBetween(day, dueOn) : null,
          slaDays: num(j.sla_ngay),
          ta: names(j.ta_phu_trach),
        };
      }).filter((j) => j.jobId !== null);
      const same = (a: string | null, b: string) => a !== null && a.toLowerCase() === b.toLowerCase();
      if (args.status !== undefined) {
        const status = STATUS_LABELS.get(args.status.toLowerCase()) ?? args.status;
        jobs = jobs.filter((j) => same(j.status, status));
      }
      if (args.division !== undefined) jobs = jobs.filter((j) => same(j.division, args.division!));
      if (args.dueWithinDays !== undefined) {
        const within = args.dueWithinDays;
        jobs = jobs.filter((j) => j.daysLeft !== null && j.daysLeft <= within && j.status === OPEN_STATUS);
      }
      const { items, more } = capped(jobs);
      const data = { today: day, jobs: items, ...(more ? { more } : {}) };
      return { text: JSON.stringify(data), data };
    },
  });
}

const HEADLINE = [
  'nhuCau', 'mo', 'dong', 'done', 'dang', 'fill', 'onb', 'cho', 'showUp', 'suDen', 'suTong',
  'onTime', 'ontime', 'overdue', 'chuaHan', 'khongSla', 'quaHanTrong', 'ttf', 'ttfTruoc', 'acc', 'phanHoi',
] as const;

const PERIODS = ['thang', 'quy', 'nam', 'ytd', 'tuy'] as const;
/** A report date: a real day of the years 2000 to 2100. */
const dateArg = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => realDay(d) && d >= '2000-01-01' && d <= '2100-12-31');

export function reportTool(call: () => Call): ToolDefinition {
  return defineTool({
    name: REPORT_TOOL,
    title: 'Báo cáo tuyển dụng',
    description:
      'Báo cáo tuyển dụng TalentHub của một kỳ, trong phạm vi người hỏi được xem: số liệu chính (nhuCau nhu cầu, done đã tuyển đủ, dang đang tuyển, fill % hoàn thành, onTime % đúng hạn, ttf số ngày tuyển trung bình, ttfTruoc của kỳ trước, onb đã onboard, showUp % đi làm, acc đồng ý offer...), thời gian tuyển theo tin (filled true: tính đến hết kỳ đã có ít nhất một người nhận việc và có ngày đồng ý offer, chưa chắc đủ số lượng, days là số ngày trung bình từ khi mở tin đến khi đồng ý offer; filled false: tính đến hết kỳ chưa ghi nhận ai như vậy, days là số ngày từ khi mở đến nay hoặc đến khi đóng)/nguồn/cấp bậc, SLA theo bước (late: số hồ sơ đang ở bước đó và đã quá SLA), tin quá hạn theo khối, phễu, số tuyển theo TA (tên). Không có dữ liệu ứng viên.',
    readOnly: true,
    inputSchema: z
      .object({
        period: z.enum(PERIODS).default('thang').describe('thang: tháng này; quy: quý này; nam: năm nay; ytd: lũy kế; tuy: từ ngày đến ngày.'),
        from: dateArg.optional().describe('Ngày bắt đầu (yyyy-mm-dd), chỉ khi period là tuy.'),
        to: dateArg.optional().describe('Ngày kết thúc (yyyy-mm-dd), chỉ khi period là tuy.'),
      })
      .strict()
      .refine(
        (a) =>
          a.period === 'tuy'
            ? a.from !== undefined && a.to !== undefined && a.from <= a.to
            : a.from === undefined && a.to === undefined,
        { message: 'from and to go with period tuy only, from <= to' },
      ),
    async handler(args, context) {
      const params = [args.period, args.from ?? '', args.to ?? '', {}];
      const r = await run(call(), REPORT_FN, context.identity.email, params);
      if (typeof r !== 'object' || r === null || Array.isArray(r)) throw new HubError('UPSTREAM_FAILED');
      const o = r as Record<string, unknown>;
      const ky = (o.ky ?? {}) as Record<string, unknown>;
      const the = (typeof o.the === 'object' && o.the !== null ? o.the : {}) as Record<string, unknown>;
      const qh = (typeof o.qhLoai === 'object' && o.qhLoai !== null ? o.qhLoai : {}) as Record<string, unknown>;
      const data = {
        period: { from: isoDate(ky.tu), to: isoDate(ky.den) },
        headline: Object.fromEntries(HEADLINE.map((k) => [k, num(the[k])])),
        // `chot`: at least one hire up to the period's end with an offer-accepted date, so `days` is the time to fill; else the days from opening
        // to now, or to the closing. Not "closed", nor every seat filled.
        timeToFillByJob: capped(rows(o.tgJob, (j) => ({ jobId: text(j.ma), title: text(j.ten), days: num(j.ngay), filled: j.chot === true, slaDays: num(j.sla) }))),
        bySource: capped(rows(o.tgNguon, (n) => ({
          source: text(n.nguon), daysToFill: num(n.ngay), onboarded: num(n.onb), onboardedPct: num(n.onbPct),
          cv: num(n.cv), offers: num(n.offer), offerPct: num(n.offerPct), cvToOfferPct: num(n.cvOffer),
        }))),
        byLevel: capped(rows(o.tgCap, (c) => ({ level: text(c.cap), daysToFill: num(c.ngay), jobs: num(c.soJob) }))),
        // `qua` is the list of the late cases, with candidate ids: only how many there are goes on.
        slaBySteps: capped(rows(o.sla, (s) => ({ step: text(s.buoc), onTimePct: num(s.pct), total: num(s.tong), late: Array.isArray(s.qua) ? s.qua.length : null }))),
        overdueByDivision: capped(rows(o.jobQuaHan, (q) => ({ division: text(q.pb), jobs: num(q.so) }))),
        overdueByType: { fullTime: num(qh.ft), partTime: num(qh.pt) },
        funnel: capped(
          (Array.isArray(o.pheu) ? o.pheu : [])
            .filter((p): p is unknown[] => Array.isArray(p))
            .map((p) => ({ stage: text(p[0]), count: num(p[1]) })),
        ),
        hiresByTa: capped(rows(o.soTuyenTA, (t) => ({ ta: text(t.ten), hires: num(t.nv) }))),
        note: text(o.ghiChu === undefined ? null : String(o.ghiChu).slice(0, MAX_TEXT)),
      };
      return { text: JSON.stringify(data), data };
    },
  });
}
