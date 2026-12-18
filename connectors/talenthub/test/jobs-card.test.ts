// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveMode, startCard, type CardApp } from '../cards/jobs/card';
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

describe('job card link from the tool result', () => {
  const meta = (link: unknown, mode: unknown = { kind: 'jobs' }) => ({ 'sapp/talenthub-card': { mode, link } });

  it('offers TalentHub from the result meta even when no job is listed', () => {
    draw({ ...ok([]), _meta: meta(LINK) });
    root.querySelector('button')!.click();
    expect(opened).toEqual([LINK]);
  });

  it('prefers the meta link over a job link, and refuses a meta link that is not http or https', () => {
    draw({ ...ok([job({ link: 'https://other.example/' })]), _meta: meta('https://talenthub.example/exec') });
    root.querySelector('button')!.click();
    draw({ ...ok([]), _meta: meta('javascript:alert(1)') });
    expect(root.querySelector('button')).toBeNull();
    expect(opened).toEqual(['https://talenthub.example/exec']);
  });

  it('shows a job without a due date as a dash in its row', () => {
    draw(ok([job({ dueOn: null, daysLeft: null })]));
    expect(cells()).toEqual([['Chuyên viên tuyển dụngKhối Vận hành', 'Đang tuyển', '2', '—', '—']]);
  });
});

describe('job card wiring to the host', () => {
  type Handler<T> = ((p: T) => void) | undefined;
  function fakeApp(options: { toolName?: string; openAnswer?: { isError?: boolean } | Error } = {}) {
    let finishConnect!: () => void;
    let failConnect!: (err: Error) => void;
    const links: string[] = [];
    const app = {
      ontoolinput: undefined as Handler<{ arguments?: Record<string, unknown> }>,
      ontoolresult: undefined as Handler<Parameters<typeof renderResult>[1]>,
      connect: () =>
        new Promise<void>((resolve, reject) => {
          finishConnect = resolve;
          failConnect = reject;
        }),
      getHostContext: () => (options.toolName ? { toolInfo: { tool: { name: options.toolName } } } : {}),
      openLink: async ({ url }: { url: string }) => {
        links.push(url);
        if (options.openAnswer instanceof Error) throw options.openAnswer;
        return options.openAnswer ?? {};
      },
    };
    return { app, links, connected: () => finishConnect(), failed: () => failConnect(new Error('no host')) };
  }
  const heading = () => root.querySelector('h1')?.textContent;
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('shows the overdue heading and message from the result meta when the host names no tool and the model passed no window', async () => {
    const { app, connected } = fakeApp();
    const started = startCard(app as unknown as CardApp, root);
    connected();
    await started;
    app.ontoolinput!({ arguments: {} });
    app.ontoolresult!({ ...ok([]), _meta: { 'sapp/talenthub-card': { mode: { kind: 'overdue', withinDays: 7 }, link: LINK } } });
    expect(heading()).toBe('Tin quá hạn hoặc đến hạn trong 7 ngày');
    expect(root.querySelector('.notice')?.textContent).toBe('Không có tin nào quá hạn hoặc đến hạn trong 7 ngày tới.');
  });

  it('uses the tool the host names when the result carries no meta, with 7 days by default', async () => {
    const { app, connected } = fakeApp({ toolName: 'talenthub_overdue_jobs' });
    const started = startCard(app as unknown as CardApp, root);
    connected();
    await started;
    app.ontoolresult!(ok([]));
    expect(heading()).toBe('Tin quá hạn hoặc đến hạn trong 7 ngày');
  });

  it('draws a result that arrives before the connection finished, and redraws it with the tool known after', async () => {
    const { app, connected } = fakeApp({ toolName: 'talenthub_overdue_jobs' });
    const started = startCard(app as unknown as CardApp, root);
    expect(root.textContent).toBe('Đang tải dữ liệu từ TalentHub…');
    app.ontoolresult!(ok([job()]));
    expect(heading()).toBe('Tin tuyển dụng');
    connected();
    await started;
    expect(heading()).toBe('Tin quá hạn hoặc đến hạn trong 7 ngày');
    expect(cells()).toHaveLength(1);
  });

  it('redraws with the window when the tool input arrives after the result', async () => {
    const { app, connected } = fakeApp();
    const started = startCard(app as unknown as CardApp, root);
    connected();
    await started;
    app.ontoolresult!(ok([]));
    expect(heading()).toBe('Tin tuyển dụng');
    app.ontoolinput!({ arguments: { withinDays: 21 } });
    expect(heading()).toBe('Tin quá hạn hoặc đến hạn trong 21 ngày');
  });

  it('replaces the drawn result with a second one', async () => {
    const { app, connected } = fakeApp();
    const started = startCard(app as unknown as CardApp, root);
    connected();
    await started;
    app.ontoolresult!(ok([job(), job()]));
    app.ontoolresult!(ok([job({ title: 'Một tin' })]));
    expect(cells()).toEqual([['Một tinKhối Vận hành', 'Đang tuyển', '2', '20/12/2026', '2 ngày']]);
  });

  it('says the connection failed when nothing was drawn yet', async () => {
    const { app, failed } = fakeApp();
    const started = startCard(app as unknown as CardApp, root);
    failed();
    await started;
    expect(root.textContent).toBe('Không kết nối được với khung chat.');
  });

  it('keeps a result already drawn when the connection then fails', async () => {
    const { app, failed } = fakeApp();
    const started = startCard(app as unknown as CardApp, root);
    app.ontoolresult!(ok([job()]));
    failed();
    await started;
    expect(cells()).toHaveLength(1);
  });

  it('ignores a host context whose toolInfo has no tool', async () => {
    const { app, connected } = fakeApp();
    app.getHostContext = () => ({ toolInfo: {} }) as never;
    const started = startCard(app as unknown as CardApp, root);
    app.ontoolresult!(ok([]));
    connected();
    await started;
    expect(heading()).toBe('Tin tuyển dụng');
  });

  it('asks the host to open the link when the button is pressed', async () => {
    const { app, links, connected } = fakeApp();
    const started = startCard(app as unknown as CardApp, root);
    connected();
    await started;
    app.ontoolresult!(ok([job()]));
    root.querySelector('button')!.click();
    await flush();
    expect(links).toEqual([LINK]);
    expect(root.querySelector('.link-failed')).toBeNull();
  });

  it.each([
    ['refuses with an error result', { isError: true }],
    ['throws', new Error('blocked')],
  ])('shows the address as text when the host %s to open it', async (_name, openAnswer) => {
    const { app, connected } = fakeApp({ openAnswer });
    const started = startCard(app as unknown as CardApp, root);
    connected();
    await started;
    app.ontoolresult!(ok([job()]));
    root.querySelector('button')!.click();
    root.querySelector('button')!.click();
    await flush();
    expect(root.querySelectorAll('.link-failed')).toHaveLength(1);
    expect(root.querySelector('.link-failed')?.textContent).toBe(`Khung chat không mở được liên kết. Địa chỉ TalentHub: ${LINK}`);
  });
});

describe('job card mode', () => {
  it.each([
    ['the result meta', { _meta: { 'sapp/talenthub-card': { mode: { kind: 'overdue', withinDays: 3 } } } }, undefined, undefined, { kind: 'overdue', withinDays: 3 }],
    ['the host tool over the arguments', {}, 'talenthub_list_jobs', { withinDays: 5 }, { kind: 'jobs' }],
    ['the overdue tool with its window', {}, 'talenthub_overdue_jobs', { withinDays: 30 }, { kind: 'overdue', withinDays: 30 }],
    ['the arguments alone', {}, undefined, { withinDays: 14 }, { kind: 'overdue', withinDays: 14 }],
    ['nothing at all', {}, undefined, undefined, { kind: 'jobs' }],
    ['a malformed meta mode', { _meta: { 'sapp/talenthub-card': { mode: { kind: 'overdue', withinDays: 99 } } } }, undefined, undefined, { kind: 'jobs' }],
    ['an out-of-range window argument', {}, 'talenthub_overdue_jobs', { withinDays: -1 }, { kind: 'overdue', withinDays: 7 }],
  ])('is decided by %s', (_name, result, tool, args, expected) => {
    expect(resolveMode(result, tool, args)).toEqual(expected);
  });
});
