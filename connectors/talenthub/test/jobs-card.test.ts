// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { describeDaysLeft, formatDate, renderLoading, renderResult, safeLink, type CardMode } from '../cards/jobs/render';

const LINK = 'https://script.google.com/a/macros/sapp.edu.vn/s/test/exec';
const JOBS: CardMode = { kind: 'jobs' };

function job(over: Record<string, unknown> = {}) {
  return {
    jobId: 'JOB-THU-BCS-01',
    title: 'Chuyên viên tuyển dụng',
    division: 'Khối Vận hành',
    level: 'Senior',
    headcount: 2,
    status: 'Đang tuyển',
    openedOn: '2026-12-01',
    dueOn: '2026-12-20',
    daysLeft: 2,
    link: LINK,
    ...over,
  };
}

let root: HTMLElement;
let opened: string[];
const draw = (result: Parameters<typeof renderResult>[1], mode: CardMode = JOBS) =>
  renderResult(root, result, mode, (url) => opened.push(url));
const ok = (jobs: unknown[]) => ({ content: [{ type: 'text', text: '…' }], structuredContent: { jobs } });
const cells = () => [...root.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));

beforeEach(() => {
  document.body.innerHTML = '<main id="card"></main>';
  root = document.getElementById('card')!;
  opened = [];
});

describe('job card rendering', () => {
  it('shows one row per job, in the order given, with title, division, status, headcount, due date and days left', () => {
    draw(ok([job(), job({ title: 'Kế toán', division: 'Khối Tài chính', status: 'Tạm dừng', headcount: 1, dueOn: '2027-01-15', daysLeft: 28 })]));
    expect(root.querySelector('h1')?.textContent).toBe('Tin tuyển dụng');
    expect(root.querySelector('.tag')?.textContent).toBe('2 tin');
    expect(cells()).toEqual([
      ['Chuyên viên tuyển dụngKhối Vận hành', 'Đang tuyển', '2', '20/12/2026', '2 ngày'],
      ['Kế toánKhối Tài chính', 'Tạm dừng', '1', '15/01/2027', '28 ngày'],
    ]);
  });

  it('marks a job past its due date so it stands out, and only that one', () => {
    draw(ok([job({ daysLeft: -3 }), job({ daysLeft: 10 })]));
    const rows = [...root.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.className)).toEqual(['late', '']);
    expect(rows[0]!.querySelector('.days')?.textContent).toBe('Quá hạn 3 ngày');
  });

  it('shows markup in a title or division as text: no element is created and nothing runs', () => {
    const hostile = '<img src=x onerror="window.__pwned=1"></script><b>x</b>';
    draw(ok([job({ title: hostile, division: hostile })]));
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('tbody b')).toBeNull();
    expect(root.querySelector('.title')?.textContent).toBe(hostile);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('asks the host to open the TalentHub link when the button is pressed, and does nothing before', () => {
    draw(ok([job()]));
    const button = root.querySelector('button');
    expect(button?.textContent).toBe('Mở trong TalentHub');
    expect(opened).toEqual([]);
    button!.click();
    expect(opened).toEqual([LINK]);
  });

  it.each(['javascript:alert(1)', 'data:text/html,<p>x</p>', 'ftp://talenthub.example/', 'not a url', '', 42, null])(
    'offers no button for the link %j, which is not http or https',
    (link) => {
      draw(ok([job({ link })]));
      expect(root.querySelector('button')).toBeNull();
      expect(cells()).toHaveLength(1);
    },
  );

  it('says there is no job, in one line, for an empty job list', () => {
    draw(ok([]));
    expect(root.querySelector('table')).toBeNull();
    expect(root.querySelector('.notice')?.textContent).toBe('Không có tin tuyển dụng nào bạn được xem.');
    expect(root.querySelector('button')).toBeNull();
  });

  it('names the window asked for when the overdue list is empty', () => {
    draw(ok([]), { kind: 'overdue', withinDays: 14 });
    expect(root.querySelector('h1')?.textContent).toBe('Tin quá hạn hoặc đến hạn trong 14 ngày');
    expect(root.querySelector('.notice')?.textContent).toBe('Không có tin nào quá hạn hoặc đến hạn trong 14 ngày tới.');
  });

  it('shows the message of an error result, and no table', () => {
    draw({ isError: true, content: [{ type: 'text', text: 'Bạn không có quyền thực hiện việc này.' }] });
    expect(root.querySelector('table')).toBeNull();
    expect(root.querySelector('.notice.error')?.textContent).toBe('Bạn không có quyền thực hiện việc này.');
  });

  it('shows a generic error when an error result carries no text', () => {
    draw({ isError: true, content: [] });
    expect(root.querySelector('.notice.error')?.textContent).toBe('Đã có lỗi khi xử lý yêu cầu.');
  });

  it.each([
    ['no structured content', undefined],
    ['jobs that is not a list', { jobs: 'x' }],
    ['a job without a title', { jobs: [job({ title: undefined })] }],
    ['a headcount that is text', { jobs: [job({ headcount: '2' })] }],
    ['days left that is text', { jobs: [job({ daysLeft: '2' })] }],
  ])('shows a generic error instead of a half-drawn table for %s', (_name, structuredContent) => {
    draw({ content: [], structuredContent });
    expect(root.querySelector('table')).toBeNull();
    expect(root.querySelector('.notice.error')?.textContent).toBe('Đã có lỗi khi xử lý yêu cầu.');
  });

  it('draws a long list of 60 jobs completely', () => {
    draw(ok(Array.from({ length: 60 }, (_, i) => job({ jobId: `JOB-${i}`, title: `Vị trí ${i}` }))));
    expect(root.querySelector('.tag')?.textContent).toBe('60 tin');
    expect(cells()).toHaveLength(60);
    expect(cells()[59]![0]).toBe('Vị trí 59Khối Vận hành');
  });

  it('replaces the first result when a second one arrives, instead of adding to it', () => {
    draw(ok([job(), job()]));
    draw(ok([job({ title: 'Một tin' })]));
    expect(cells()).toHaveLength(1);
    expect(root.querySelectorAll('table')).toHaveLength(1);
  });

  it('shows a loading line before any result', () => {
    renderLoading(root);
    expect(root.textContent).toBe('Đang tải dữ liệu từ TalentHub…');
  });
});

describe('job card values', () => {
  it.each([
    [null, { text: '—', tone: 'plain' }],
    [-1, { text: 'Quá hạn 1 ngày', tone: 'late' }],
    [0, { text: 'Hết hạn hôm nay', tone: 'soon' }],
    [7, { text: '7 ngày', tone: 'soon' }],
    [8, { text: '8 ngày', tone: 'plain' }],
  ])('describes %j days left', (days, expected) => {
    expect(describeDaysLeft(days)).toEqual(expected);
  });

  it.each([
    [null, '—'],
    ['2026-12-20', '20/12/2026'],
    ['20/12/2026', '20/12/2026'],
  ])('formats the due date %j', (value, expected) => {
    expect(formatDate(value)).toBe(expected);
  });

  it.each([
    ['https://a.example/x', 'https://a.example/x'],
    ['http://a.example/', 'http://a.example/'],
    ['JAVASCRIPT:alert(1)', undefined],
    [' javascript:alert(1)', undefined],
  ])('keeps only http and https links: %j', (value, expected) => {
    expect(safeLink(value)).toBe(expected);
  });
});
