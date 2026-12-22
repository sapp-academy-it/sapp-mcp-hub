import { describe, expect, it } from 'vitest';
import { createBridge, DATA_FAILED_MESSAGE, HOST_FAILED_MESSAGE, type BridgeApp } from '../cards/app-bridge/bridge';

type Result = Awaited<ReturnType<BridgeApp['callServerTool']>>;

function fakeHost(options: { connect?: Promise<void>; answer?: (params: unknown) => Promise<Result>; linkAnswer?: Promise<{ isError?: boolean }> } = {}) {
  const sent: unknown[] = [];
  const opened: string[] = [];
  const app = {
    ontoolresult: undefined as BridgeApp['ontoolresult'],
    connect: () => options.connect ?? Promise.resolve(),
    callServerTool: (params: unknown) => {
      sent.push(params);
      return options.answer ? options.answer(params) : Promise.resolve({ content: [], structuredContent: { ok: 1 } });
    },
    openLink: ({ url }: { url: string }) => {
      opened.push(url);
      return options.linkAnswer ?? Promise.resolve({});
    },
  };
  return { app: app as unknown as BridgeApp & { ontoolresult: (r: Result) => void }, sent, opened };
}

const CONFIG = { app: 'overview', dataTool: 'talenthub_mini_app_data' };

describe('the mini app bridge', () => {
  it('sends a data call to the data tool with the screen id, the action and the params', async () => {
    const host = fakeHost();
    const hub = createBridge(host.app, CONFIG);
    expect(await hub.call('byDivision', { division: 'Kinh doanh' })).toEqual({ ok: 1 });
    expect(await hub.call('load')).toEqual({ ok: 1 });
    expect(host.sent).toEqual([
      { name: 'talenthub_mini_app_data', arguments: { app: 'overview', action: 'byDivision', params: { division: 'Kinh doanh' } } },
      { name: 'talenthub_mini_app_data', arguments: { app: 'overview', action: 'load', params: {} } },
    ]);
  });

  it('rejects a refused data call with the hub\'s own message', async () => {
    const host = fakeHost({
      answer: async () => ({ isError: true, content: [{ type: 'text', text: 'Bạn không có quyền thực hiện việc này.' }] }),
    });
    await expect(createBridge(host.app, CONFIG).call('load')).rejects.toThrow('Bạn không có quyền thực hiện việc này.');
  });

  it('rejects with a readable message when the host call fails or an error has no text', async () => {
    const thrown = fakeHost({ answer: () => Promise.reject(new Error('socket hang up: 10.0.0.1')) });
    const silent = fakeHost({ answer: async () => ({ isError: true, content: [] }) });
    await expect(createBridge(thrown.app, CONFIG).call('load')).rejects.toThrow(DATA_FAILED_MESSAGE);
    await expect(createBridge(silent.app, CONFIG).call('load')).rejects.toThrow(DATA_FAILED_MESSAGE);
  });

  it('gives the opening result to a page that subscribes before it arrives and to one that subscribes after', () => {
    const host = fakeHost();
    const hub = createBridge(host.app, CONFIG);
    const early: unknown[] = [];
    hub.onData((d) => early.push(d));
    host.app.ontoolresult({ content: [], structuredContent: { openJobs: 4 } });
    const late: unknown[] = [];
    hub.onData((d) => late.push(d));
    expect([early, late]).toEqual([[{ openJobs: 4 }], [{ openJobs: 4 }]]);
  });

  it('passes an opening error to onError instead of onData', () => {
    const host = fakeHost();
    const hub = createBridge(host.app, CONFIG);
    const data: unknown[] = [];
    const errors: string[] = [];
    hub.onData((d) => data.push(d));
    host.app.ontoolresult({ isError: true, content: [{ type: 'text', text: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.' }] });
    hub.onError((m) => errors.push(m));
    expect([data, errors]).toEqual([[], ['Hệ thống nguồn đang lỗi, vui lòng thử lại sau.']]);
  });

  it('tells the page when the host cannot connect, and refuses its data calls with that message', async () => {
    const host = fakeHost({ connect: Promise.reject(new Error('no host')) });
    const hub = createBridge(host.app, CONFIG);
    const errors: string[] = [];
    hub.onError((m) => errors.push(m));
    await expect(hub.call('load')).rejects.toThrow(HOST_FAILED_MESSAGE);
    expect(errors).toEqual([HOST_FAILED_MESSAGE]);
    expect(host.sent).toEqual([]);
  });

  it('reports whether the host opened a link', async () => {
    const yes = fakeHost();
    const no = fakeHost({ linkAnswer: Promise.resolve({ isError: true }) });
    const broken = fakeHost({ linkAnswer: Promise.reject(new Error('x')) });
    expect(await createBridge(yes.app, CONFIG).openLink('https://talenthub.example')).toBe(true);
    expect(await createBridge(no.app, CONFIG).openLink('https://talenthub.example')).toBe(false);
    expect(await createBridge(broken.app, CONFIG).openLink('https://talenthub.example')).toBe(false);
  });
});
