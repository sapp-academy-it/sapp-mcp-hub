// @vitest-environment happy-dom
import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startPageCard, type PageCardApp } from '../cards/page/card';
import { renderLinkFailed, renderPage } from '../cards/page/render';

const LINK = 'https://script.google.com/a/macros/sapp.edu.vn/s/test/exec';
const PAGE = '<!DOCTYPE html><html><body><div id="app">Trang TalentHub</div></body></html>';

let root: HTMLElement;
let opened: string[];
const draw = (result: Parameters<typeof renderPage>[1]) => renderPage(root, result, (url) => opened.push(url));
const page = (html: unknown, link: unknown = LINK, token: unknown = 'TOKEN-1') => ({
  content: [{ type: 'text', text: 'Đã mở trang TalentHub…' }],
  structuredContent: { link },
  _meta: { 'sapp/talenthub-page': { html, link, token } },
});

beforeEach(() => {
  document.body.innerHTML = '<main id="card"></main>';
  root = document.getElementById('card')!;
  opened = [];
});

// Message listeners of earlier cards stay on the window: emptying the card keeps them from finding its frame.
afterEach(() => root.replaceChildren());

describe('page card rendering', () => {
  it('puts the page in one frame whose sandbox allows scripts only, under a bar with the button', () => {
    draw(page(PAGE));
    const frames = root.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(frames[0]!.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frames[0]!.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frames[0]!.srcdoc).toBe(PAGE);
    expect(root.querySelector('h1')?.textContent).toBe('TalentHub');
    expect(root.querySelector('button')?.textContent).toBe('Mở trong TalentHub');
    expect([...root.querySelector('header')!.children].map((part) => part.textContent)).toEqual(['TalentHub', 'Mở trong TalentHub']);
  });

  it('never parses the page into the card: markup and scripts in it create no element of the card', () => {
    const hostile =
      '<script>window.parent.postMessage({jsonrpc:"2.0",method:"ui/open-link"},"*");top.location="https://evil.example"</script>' +
      '</script><iframe srcdoc="<p>x</p>"></iframe><img src=x onerror="parent.document.body.innerHTML=1">';
    draw(page(hostile));
    expect(root.querySelectorAll('script, img')).toHaveLength(0);
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
    expect(root.querySelector('iframe')!.srcdoc).toBe(hostile);
    expect(root.querySelector('iframe')!.getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('opens only the http or https link on the button, and offers no button for another scheme', () => {
    draw(page(PAGE));
    root.querySelector('button')!.click();
    expect(opened).toEqual([LINK]);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', null]) {
      draw(page(PAGE, bad));
      expect(root.querySelector('button')).toBeNull();
      expect(root.querySelector('iframe')).not.toBeNull();
    }
  });

  it('shows the message of an error result and no page', () => {
    draw({ isError: true, content: [{ type: 'text', text: 'Bạn không có quyền thực hiện thao tác này.' }] });
    expect(root.textContent).toBe('Bạn không có quyền thực hiện thao tác này.');
    expect(root.querySelector('iframe')).toBeNull();
  });

  it.each([
    ['no _meta', { content: [] }],
    ['an empty page', page('')],
    ['a page that is not text', page(42)],
  ])('shows the generic error, not a blank frame, for %s', (_name, result) => {
    draw(result);
    expect(root.textContent).toBe('Đã có lỗi khi xử lý yêu cầu.');
    expect(root.querySelector('iframe')).toBeNull();
  });

  it('puts the address as text above the page when the host will not open it', () => {
    draw(page(PAGE));
    renderLinkFailed(root, LINK);
    renderLinkFailed(root, LINK);
    expect(root.querySelectorAll('.link-failed')).toHaveLength(1);
    expect(root.children[1]!.className).toBe('notice error link-failed');
    expect(root.querySelector('.mono')?.textContent).toBe(LINK);
  });
});

describe('page card wiring', () => {
  let added: string[];
  beforeEach(() => {
    added = [];
    const original = window.addEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((type: string, ...rest: unknown[]) => {
      added.push(type);
      return (original as (t: string, ...r: unknown[]) => void)(type, ...rest);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  function fakeApp(connect: () => Promise<void>) {
    const app = { ontoolresult: undefined, connect, openLink: async () => ({}) } as unknown as PageCardApp;
    return app;
  }

  it('shows a result that arrives before the connection completes, then the latest result', async () => {
    let finish!: () => void;
    const app = fakeApp(() => new Promise<void>((r) => (finish = r)));
    const started = startPageCard(app, root);
    expect(root.textContent).toBe('Đang mở trang TalentHub…');
    app.ontoolresult!(page('<p>một</p>') as never);
    expect(root.querySelector('iframe')!.srcdoc).toBe('<p>một</p>');
    finish();
    await started;
    app.ontoolresult!(page('<p>hai</p>') as never);
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
    expect(root.querySelector('iframe')!.srcdoc).toBe('<p>hai</p>');
  });

  it('with the real MCP Apps App, draws a result posted by its host and ignores the same message from another frame', async () => {
    void startPageCard(new App({ name: 'talenthub-page-card', version: '1.0.0' }), root).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 10));
    const message = (html: string) => ({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: page(html),
    });
    // What the page in the sandboxed frame could send: the source is its own window, not the card's parent.
    window.dispatchEvent(new MessageEvent('message', { data: message('<p>giả mạo</p>'), source: {} as Window }));
    await new Promise((r) => setTimeout(r, 10));
    expect(root.textContent).toBe('Đang mở trang TalentHub…');
    expect(root.querySelector('iframe')).toBeNull();
    // The host: the card's parent frame (here, in a test, the window itself).
    window.dispatchEvent(new MessageEvent('message', { data: message('<p>thật</p>'), source: window.parent }));
    await new Promise((r) => setTimeout(r, 10));
    expect(root.querySelector('iframe')?.srcdoc).toBe('<p>thật</p>');
  });

  it('says the connection failed only when nothing is drawn yet', async () => {
    await startPageCard(fakeApp(() => Promise.reject(new Error('no host'))), root);
    expect(root.textContent).toBe('Không kết nối được với khung chat.');

    let fail!: () => void;
    const app = fakeApp(() => new Promise<void>((_ok, no) => (fail = () => no(new Error('no host')))));
    const started = startPageCard(app, root);
    app.ontoolresult!(page(PAGE) as never);
    fail();
    await started;
    expect(root.querySelector('iframe')).not.toBeNull();
  });
});

describe('page card actions (google.script.run from the page)', () => {
  type Call = { name: string; arguments: unknown };
  type Card = { ontoolresult: (result: unknown) => void };
  const posted: { message: unknown; origin: string }[] = [];
  const frameWindow = { postMessage: (message: unknown, origin: string) => posted.push({ message, origin }) };
  const done = (result: unknown) => ({ content: [{ type: 'text', text: 'Đã chạy thao tác.' }], _meta: { 'sapp/talenthub-action': { result } } });

  function start(answer: (call: Call, options: unknown) => Promise<unknown>, token: unknown = 'TOKEN-1') {
    posted.length = 0;
    const calls: Call[] = [];
    const options: unknown[] = [];
    const app = {
      ontoolresult: undefined,
      connect: async () => undefined,
      openLink: async () => ({}),
      callServerTool: (call: Call, opts: unknown) => {
        calls.push(call);
        options.push(opts);
        return answer(call, opts);
      },
    } as unknown as PageCardApp;
    void startPageCard(app, root);
    (app as unknown as Card).ontoolresult(page(PAGE, LINK, token));
    // happy-dom gives a srcdoc frame no window of its own: this one stands in for the frame's.
    const frame = root.querySelector('iframe')!;
    Object.defineProperty(frame, 'contentWindow', { value: frameWindow, configurable: true });
    const send = (data: unknown, ...from: unknown[]) => {
      const source = from.length > 0 ? from[0] : frameWindow;
      window.dispatchEvent(new MessageEvent('message', { data, source: source as Window }));
      return new Promise((r) => setTimeout(r, 5));
    };
    return { app: app as unknown as Card, calls, options, send };
  }
  const request = { sappHubAction: true, id: 4, fn: 'apiLuuDon', params: [{ id: 7 }] };
  const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));

  it('runs a call from its own frame through the action tool with the page\'s token and posts the result back to that frame', async () => {
    const t = start(async () => done({ saved: 3 }));
    await t.send(request);
    expect(t.calls).toEqual([{ name: 'talenthub_page_action', arguments: { fn: 'apiLuuDon', params: [{ id: 7 }], token: 'TOKEN-1' } }]);
    expect(posted).toEqual([{ message: { sappHubReply: true, id: 4, ok: true, result: { saved: 3 } }, origin: '*' }]);
  });

  it('waits for the hub longer than the hub waits for TalentHub (125 s against 120 s), so a slow write is not shown as failed', async () => {
    const t = start(async () => done(1));
    await t.send(request);
    expect(t.options).toEqual([{ timeout: 125000 }]);
  });

  it.each([['null', null], ['a number', 7], ['a boolean', true]])('does not call the hub at all when the page\'s token is %s, and tells the page it failed', async (_name, token) => {
    const t = start(async () => done(1), token);
    await t.send(request);
    expect(t.calls).toEqual([]);
    expect(posted).toEqual([{ message: { sappHubReply: true, id: 4, ok: false, message: 'Không thực hiện được thao tác trên TalentHub.' }, origin: '*' }]);
  });

  it('uses the token of the page now shown, not of an earlier one', async () => {
    const t = start(async () => done(1), 'OLD');
    t.app.ontoolresult(page(PAGE, LINK, 'NEW'));
    Object.defineProperty(root.querySelector('iframe')!, 'contentWindow', { value: frameWindow, configurable: true });
    await t.send(request);
    expect(t.calls.map((c) => (c.arguments as { token: string }).token)).toEqual(['NEW']);
  });

  it('posts the hub\'s message as the failure when the tool refuses', async () => {
    const refused = start(async () => ({ isError: true, content: [{ type: 'text', text: 'Ứng viên đã được chuyển bước.' }] }));
    await refused.send(request);
    expect(posted).toEqual([{ message: { sappHubReply: true, id: 4, ok: false, message: 'Ứng viên đã được chuyển bước.' }, origin: '*' }]);
  });

  it('posts a plain message as the failure when the host call itself fails, never the error text', async () => {
    const broken = start(() => Promise.reject(new Error('socket hang up')));
    await broken.send(request);
    expect(posted).toEqual([{ message: { sappHubReply: true, id: 4, ok: false, message: 'Không thực hiện được thao tác trên TalentHub.' }, origin: '*' }]);
  });

  it('says the data was too large when the failure is the hub\'s 413, and nothing more specific otherwise', async () => {
    const big = start(() => Promise.reject(new Error('Error POSTing to endpoint (HTTP 413): Request body too large.')));
    await big.send(request);
    expect(posted).toEqual([{ message: { sappHubReply: true, id: 4, ok: false, message: 'Dữ liệu gửi đi quá lớn.' }, origin: '*' }]);
  });

  it('does not show a result as a success when the answer has no result in _meta, nor the raw text of it', async () => {
    const t = start(async () => ({ content: [{ type: 'text', text: '{"result":{"ten":"Nguyễn Văn A"}}' }], structuredContent: { result: 1 } }));
    await t.send(request);
    expect(posted).toEqual([{ message: { sappHubReply: true, id: 4, ok: false, message: 'Không thực hiện được thao tác trên TalentHub.' }, origin: '*' }]);
  });

  it('ignores a message whose source is not the frame: the host, another frame, or nothing', async () => {
    const t = start(async () => done(1));
    for (const source of [window.parent, {}, null, undefined]) await t.send(request, source);
    expect(t.calls).toEqual([]);
    expect(posted).toEqual([]);
  });

  it.each([
    ['no marker', { id: 4, fn: 'apiX', params: [] }],
    ['a marker that is not true', { ...request, sappHubAction: 'true' }],
    ['an id that is a string', { ...request, id: '4' }],
    ['a fractional id', { ...request, id: 1.5 }],
    ['an fn that is a number', { ...request, fn: 7 }],
    ['an fn outside the pattern', { ...request, fn: 'doThing' }],
    ['an fn with a dot', { ...request, fn: 'apiA.b' }],
    ['params that are an object', { ...request, params: { a: 1 } }],
    ['params over 4 MB', { ...request, params: ['a'.repeat(4 * 1024 * 1024)] }],
    ['params under 4 MB in characters but over it in UTF-8 bytes', { ...request, params: ['ế'.repeat(1_500_000)] }],
    ['null', null],
    ['a string', 'apiX'],
  ])('ignores a message from its frame with %s', async (_name, data) => {
    const t = start(async () => done(1));
    await t.send(data);
    expect(t.calls).toEqual([]);
    expect(posted).toEqual([]);
  });

  it('takes params of exactly 4 MB', async () => {
    const t = start(async () => done(1));
    await t.send({ ...request, params: ['a'.repeat(4 * 1024 * 1024 - 4)] });
    expect(t.calls).toHaveLength(1);
  });

  it('runs at most 2 calls at a time and the rest in the order they came, as slots free up', async () => {
    const release: (() => void)[] = [];
    const t = start((call) => new Promise((r) => release.push(() => r(done((call.arguments as { fn: string }).fn)))));
    for (const id of [1, 2, 3, 4, 5]) window.dispatchEvent(new MessageEvent('message', { data: { ...request, id, fn: `apiN${id}` }, source: frameWindow as unknown as Window }));
    await wait();
    expect(t.calls.map((c) => (c.arguments as { fn: string }).fn)).toEqual(['apiN1', 'apiN2']);
    release.shift()!();
    await wait();
    expect(t.calls.map((c) => (c.arguments as { fn: string }).fn)).toEqual(['apiN1', 'apiN2', 'apiN3']);
    release.shift()!();
    release.shift()!();
    await wait();
    expect(t.calls.map((c) => (c.arguments as { fn: string }).fn)).toEqual(['apiN1', 'apiN2', 'apiN3', 'apiN4', 'apiN5']);
    expect(posted.map((p) => (p.message as { id: number }).id)).toEqual([1, 2, 3]);
  });

  it('frees the slot and fails the call when the host call throws at once, instead of returning a promise', async () => {
    let n = 0;
    const t = start(() => {
      if (n++ < 2) throw new Error('bridge closed');
      return Promise.resolve(done(1));
    });
    for (const id of [1, 2, 3]) window.dispatchEvent(new MessageEvent('message', { data: { ...request, id }, source: frameWindow as unknown as Window }));
    await wait();
    expect(t.calls).toHaveLength(3);
    expect(posted.map((p) => `${(p.message as { id: number }).id}:${(p.message as { ok: boolean }).ok}`)).toEqual(['1:false', '2:false', '3:true']);
  });

  it('queues at most 20 waiting calls and fails the next one at once with the generic message', async () => {
    const t = start(() => new Promise(() => undefined));
    for (let id = 1; id <= 23; id++) window.dispatchEvent(new MessageEvent('message', { data: { ...request, id }, source: frameWindow as unknown as Window }));
    await wait();
    // 2 running, 20 waiting, the 23rd refused.
    expect(t.calls).toHaveLength(2);
    expect(posted).toEqual([{ message: { sappHubReply: true, id: 23, ok: false, message: 'Không thực hiện được thao tác trên TalentHub.' }, origin: '*' }]);
  });

  it('frees the slot when a call fails, so the queue goes on', async () => {
    let n = 0;
    const t = start(() => (n++ < 2 ? Promise.reject(new Error('boom')) : Promise.resolve(done(1))));
    for (const id of [1, 2, 3]) window.dispatchEvent(new MessageEvent('message', { data: { ...request, id }, source: frameWindow as unknown as Window }));
    await wait();
    expect(t.calls).toHaveLength(3);
  });

  it('drops a reply for a page that has been replaced by another result in the meantime', async () => {
    let answer!: (r: unknown) => void;
    const t = start(() => new Promise((r) => (answer = r)));
    await t.send(request);
    t.app.ontoolresult(page('<p>trang khác</p>'));
    answer(done(1));
    await wait();
    expect(posted).toEqual([]);
  });

  it('does not start a call that waited in the queue while its page was replaced', async () => {
    const release: (() => void)[] = [];
    const t = start(() => new Promise((r) => release.push(() => r(done(1)))));
    for (const id of [1, 2, 3]) window.dispatchEvent(new MessageEvent('message', { data: { ...request, id }, source: frameWindow as unknown as Window }));
    await wait();
    t.app.ontoolresult(page('<p>trang khác</p>'));
    release.shift()!();
    release.shift()!();
    await wait();
    expect(t.calls).toHaveLength(2);
  });

  it('keeps the frame\'s sandbox at allow-scripts only', () => {
    start(async () => ({}));
    expect(root.querySelector('iframe')!.getAttribute('sandbox')).toBe('allow-scripts');
  });
});

describe('page card links (a link clicked in the page)', () => {
  const frameWindow = { postMessage() {} };
  const activation = (value: unknown) => Object.defineProperty(window.navigator, 'userActivation', { value, configurable: true });
  afterEach(() => activation(undefined));

  function start(openLink: () => Promise<unknown> = async () => ({})) {
    const opened: unknown[] = [];
    const app = {
      ontoolresult: undefined,
      connect: async () => undefined,
      openLink: (args: unknown) => {
        opened.push(args);
        return openLink();
      },
      callServerTool: async () => ({}),
    } as unknown as PageCardApp;
    void startPageCard(app, root);
    app.ontoolresult!(page(PAGE) as never);
    Object.defineProperty(root.querySelector('iframe')!, 'contentWindow', { value: frameWindow, configurable: true });
    const send = (data: unknown, source: unknown = frameWindow) => {
      window.dispatchEvent(new MessageEvent('message', { data, source: source as Window }));
      return new Promise((r) => setTimeout(r, 5));
    };
    return { opened, send };
  }
  const request = { sappHubOpen: true, url: 'https://meet.google.com/abc' };

  it('asks the host to open the link, also when the browser says a person has just clicked', async () => {
    const t = start();
    await t.send(request);
    activation({ isActive: true });
    await t.send(request);
    expect(t.opened).toEqual([{ url: 'https://meet.google.com/abc' }, { url: 'https://meet.google.com/abc' }]);
  });

  it('opens nothing when no person has just clicked in the page', async () => {
    const t = start();
    activation({ isActive: false });
    await t.send(request);
    expect(t.opened).toEqual([]);
  });

  it('ignores a request from any window but its own frame', async () => {
    const t = start();
    for (const source of [window.parent, {}, null]) await t.send(request, source);
    expect(t.opened).toEqual([]);
  });

  it.each([
    ['no marker', { url: 'https://a.vn' }],
    ['a marker that is not true', { sappHubOpen: 1, url: 'https://a.vn' }],
    ['an address that is not text', { sappHubOpen: true, url: { href: 'https://a.vn' } }],
    ['a javascript address', { sappHubOpen: true, url: 'javascript:alert(1)' }],
    ['a data address', { sappHubOpen: true, url: 'data:text/html,x' }],
    ['a relative address', { sappHubOpen: true, url: '/exec' }],
    ['an address over 2048 characters', { sappHubOpen: true, url: `https://a.vn/${'x'.repeat(2048)}` }],
  ])('ignores a request with %s', async (_name, data) => {
    const t = start();
    await t.send(data);
    expect(t.opened).toEqual([]);
  });

  it('shows the address as text when the host will not open it, and keeps the page', async () => {
    const t = start(async () => ({ isError: true }));
    await t.send(request);
    expect(root.querySelector('.link-failed')!.textContent).toBe('Khung chat không mở được liên kết. Địa chỉ: https://meet.google.com/abc');
    expect(root.querySelector('iframe')).not.toBeNull();
  });
});
