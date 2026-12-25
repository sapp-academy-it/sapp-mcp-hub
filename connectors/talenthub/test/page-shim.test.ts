import { describe, expect, it, vi } from 'vitest';
import { installShim, TOO_LARGE_MESSAGE, UNSUPPORTED_MESSAGE, type ShimClick, type ShimWindow } from '../cards/page-shim/shim';

// The runner answers to any function name, so a test can call any of them: a typed index would force a check before every call.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Runner = any;

/** A page window with a fake card as its parent: what the page posts is recorded, replies are delivered by hand. */
function fakePage() {
  const posted: { message: unknown; origin: string }[] = [];
  const parent = { postMessage: (message: unknown, origin: string) => posted.push({ message, origin }) };
  let listener!: (event: { source: unknown; data: unknown }) => void;
  const win: ShimWindow = { parent, addEventListener: (type, l) => void (type === 'message' && (listener = l as typeof listener)) };
  installShim(win);
  const run = (win.google!.script as { run: Runner }).run;
  const reply = (data: unknown, source: unknown = parent) => listener({ source, data });
  return { run, posted, reply, parent };
}

describe('the google.script.run shim', () => {
  it('posts the call to the card with an id, the function and its arguments', () => {
    const p = fakePage();
    p.run.apiLuuDon({ id: 7 }, 'x');
    expect(p.posted).toEqual([{ message: { sappHubAction: true, id: 1, fn: 'apiLuuDon', params: [{ id: 7 }, 'x'] }, origin: '*' }]);
  });

  it('gives the success handler the result and the failure handler an error with the message, each with the user object', () => {
    const p = fakePage();
    const ok = vi.fn();
    const fail = vi.fn();
    p.run.withSuccessHandler(ok).withFailureHandler(fail).withUserObject('ctx').apiA();
    p.run.withSuccessHandler(ok).withFailureHandler(fail).withUserObject('ctx2').apiB();
    p.reply({ sappHubReply: true, id: 1, ok: true, result: { saved: 3 } });
    p.reply({ sappHubReply: true, id: 2, ok: false, message: 'Ứng viên đã được chuyển bước.' });
    expect(ok.mock.calls).toEqual([[{ saved: 3 }, 'ctx']]);
    const [error, user] = fail.mock.calls[0]!;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Ứng viên đã được chuyển bước.');
    expect(user).toBe('ctx2');
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it('takes the handlers in any order, and a handler set for one call does not stay on the next', () => {
    const p = fakePage();
    const first = vi.fn();
    const other = vi.fn();
    p.run.withUserObject(1).withSuccessHandler(first).apiA();
    p.run.withSuccessHandler(other).apiB();
    p.run.apiC();
    p.reply({ sappHubReply: true, id: 1, ok: true, result: 'a' });
    p.reply({ sappHubReply: true, id: 2, ok: true, result: 'b' });
    p.reply({ sappHubReply: true, id: 3, ok: true, result: 'c' });
    expect(first.mock.calls).toEqual([['a', 1]]);
    expect(other.mock.calls).toEqual([['b', undefined]]);
  });

  it('fails quietly with no failure handler, and answers each call once', () => {
    const p = fakePage();
    const ok = vi.fn();
    p.run.withSuccessHandler(ok).apiA();
    p.reply({ sappHubReply: true, id: 1, ok: false, message: 'x' });
    p.reply({ sappHubReply: true, id: 1, ok: true, result: 'late' });
    expect(ok).not.toHaveBeenCalled();
  });

  it('ignores replies from anything but the card, with the wrong shape, or for a call it never made', () => {
    const p = fakePage();
    const ok = vi.fn();
    p.run.withSuccessHandler(ok).apiA();
    p.reply({ sappHubReply: true, id: 1, ok: true, result: 'spoof' }, { postMessage() {} });
    p.reply({ sappHubReply: true, id: 1, ok: 'yes', result: 'x' });
    p.reply({ sappHubReply: true, id: '1', ok: true, result: 'x' });
    p.reply({ id: 1, ok: true, result: 'x' });
    p.reply({ sappHubReply: true, id: 99, ok: true, result: 'x' });
    p.reply(null);
    expect(ok).not.toHaveBeenCalled();
    p.reply({ sappHubReply: true, id: 1, ok: true, result: 'real' });
    expect(ok.mock.calls).toEqual([['real', undefined]]);
  });

  it('is not mistaken for a promise, and a name that is not an api function fails at once without a message to the card', async () => {
    const p = fakePage();
    expect(p.run.then).toBeUndefined();
    expect(await Promise.resolve(p.run)).toBe(p.run);
    const fail = vi.fn();
    for (const name of ['doThing', '__proto__x', 'api', `api${'a'.repeat(61)}`]) p.run.withFailureHandler(fail)[name]();
    await new Promise((r) => setTimeout(r, 5));
    expect(p.posted).toEqual([]);
    expect(fail.mock.calls).toHaveLength(4);
    expect(fail.mock.calls[0]![0]).toBeInstanceOf(Error);
    expect(fail.mock.calls[0]![0].message).toBe(UNSUPPORTED_MESSAGE);
  });

  it('refuses params over 4 MB in the page itself, so nothing too large is posted', async () => {
    const p = fakePage();
    const fail = vi.fn();
    p.run.withFailureHandler(fail).apiA('a'.repeat(4 * 1024 * 1024));
    await new Promise((r) => setTimeout(r, 5));
    expect(p.posted).toEqual([]);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(fail.mock.calls[0]![0].message).toBe(TOO_LARGE_MESSAGE);
  });

  it('measures the 4 MB in UTF-8 bytes: 1.5 million three-byte characters are refused in the page', async () => {
    const p = fakePage();
    const fail = vi.fn();
    p.run.withFailureHandler(fail).apiA('ế'.repeat(1_500_000));
    await new Promise((r) => setTimeout(r, 5));
    expect(p.posted).toEqual([]);
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it('fails the call, and forgets it, when the browser cannot copy the arguments', async () => {
    const win: ShimWindow = {
      parent: {
        postMessage() {
          throw new DOMException('could not be cloned', 'DataCloneError');
        },
      },
      addEventListener() {},
    };
    installShim(win);
    const fail = vi.fn();
    (win.google!.script!.run as Runner).withFailureHandler(fail).apiA(() => 1);
    await new Promise((r) => setTimeout(r, 5));
    expect(fail).toHaveBeenCalledTimes(1);
    expect(fail.mock.calls[0]![0]).toBeInstanceOf(Error);
    expect(fail.mock.calls[0]![0].message).toBe(UNSUPPORTED_MESSAGE);
  });

  it('keeps the page\'s own google object and adds script.run to it', () => {
    const parent = { postMessage() {} };
    const win: ShimWindow = { parent, addEventListener() {}, google: { script: { host: 'kept' } } };
    installShim(win);
    expect(win.google!.script!.host).toBe('kept');
    expect(typeof win.google!.script!.run).toBe('object');
  });
});

describe('links of the page', () => {
  /** A click on an element inside `<a href=...>`, or outside any link when href is null. */
  function click(href: string | null, over: Partial<ShimClick> = {}) {
    const posted: unknown[] = [];
    let onClick!: (event: ShimClick) => void;
    installShim({
      parent: { postMessage: (message) => posted.push(message) },
      // On the window: it runs after every listener of the page's document, so a click the page handled there is seen as handled.
      addEventListener: (type, l) => void (type === 'click' && (onClick = l as typeof onClick)),
    });
    const link = href === null ? null : { getAttribute: () => href };
    const preventDefault = vi.fn();
    onClick({ defaultPrevented: false, isTrusted: true, target: { closest: () => link }, preventDefault, ...over });
    return { posted, preventDefault };
  }

  it('asks the card to open an http or https link, instead of the new tab the frame may not open', () => {
    const c = click('https://meet.google.com/abc-defg-hij');
    expect(c.posted).toEqual([{ sappHubOpen: true, url: 'https://meet.google.com/abc-defg-hij' }]);
    expect(c.preventDefault).toHaveBeenCalledTimes(1);
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'mailto:a@b.vn', '#tab', '/exec', '', null])('leaves the link %j alone', (href) => {
    const c = click(href);
    expect(c.posted).toEqual([]);
    expect(c.preventDefault).not.toHaveBeenCalled();
  });

  it('leaves alone a click the page handled itself, one made by a script, and one on something that is not an element', () => {
    expect(click('https://a.vn', { defaultPrevented: true }).posted).toEqual([]);
    expect(click('https://a.vn', { isTrusted: false }).posted).toEqual([]);
    expect(click('https://a.vn', { target: null }).posted).toEqual([]);
  });
});
