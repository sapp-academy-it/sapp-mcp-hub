import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  acceptExtras,
  concurrencyLimiter,
  defineConnector,
  defineTool,
  loadExtras,
  type ConnectorExtras,
  type ExtrasRequest,
  type ToolDefinition,
} from '../src/index';

const tool = (name: string, card?: string): ToolDefinition =>
  defineTool({ name, description: 'd', inputSchema: z.object({}), card, handler: async () => ({ text: 'ok' }) });

function connector(extras?: (r: ExtrasRequest) => Promise<ConnectorExtras>) {
  return defineConnector({
    id: 'demo',
    title: 'Demo',
    description: 'd',
    tools: [tool('demo_fixed')],
    cards: [{ uri: 'ui://demo/own.html', title: 'Own', html: '<p>own</p>' }],
    extras,
  });
}

const limiter = concurrencyLimiter(2);
const identity = { email: 'a@sapp.edu.vn' };

describe('accepting a connector\'s extras', () => {
  it('drops tools and cards that break the connector\'s rules and keeps the rest', () => {
    const accepted = acceptExtras(connector(), {
      cards: [
        { uri: 'ui://demo/a.html', title: 'A', html: '<p>a</p>' },
        { uri: 'ui://demo/own.html', title: 'taken', html: '<p>x</p>' },
        { uri: 'ui://other/b.html', title: 'other connector', html: '<p>x</p>' },
        { uri: 'ui://demo/../c.html', title: 'path', html: '<p>x</p>' },
        { uri: 'ui://demo/e.html', title: 'empty', html: '  ' },
        { uri: 'ui://demo/a.html', title: 'twice', html: '<p>x</p>' },
        { uri: 'ui://demo/lazy.html', title: 'lazy', html: async () => '' },
      ],
      tools: [
        tool('demo_a', 'ui://demo/a.html'),
        tool('demo_fixed'),
        tool('Demo-Bad'),
        tool('demo_a'),
        tool('demo_missing_card', 'ui://demo/missing.html'),
        tool('demo_own_card', 'ui://demo/own.html'),
      ],
    });
    expect(accepted.cards.map((c) => c.title)).toEqual(['A', 'lazy']);
    expect(accepted.tools.map((t) => t.name)).toEqual(['demo_a', 'demo_own_card']);
  });
});

describe('loading a connector\'s extras', () => {
  function recording(result: ConnectorExtras = { tools: [], cards: [] }) {
    const requests: ExtrasRequest[] = [];
    const c = connector(async (r) => {
      requests.push(r);
      return result;
    });
    return { c, requests };
  }

  it('does not ask the connector for a call to its own tool, a read of its own card or an initialize', async () => {
    const { c, requests } = recording();
    for (const body of [
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'demo_fixed' } },
      { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://demo/own.html' } },
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      'not an object',
    ]) {
      expect(await loadExtras(c, identity, body, { limiter })).toBeUndefined();
    }
    expect(requests).toEqual([]);
  });

  it('asks for listing methods, and names the unknown tools and pages a request calls or reads', async () => {
    const { c, requests } = recording();
    await loadExtras(c, identity, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { limiter });
    await loadExtras(
      c,
      identity,
      [
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'demo_screen_x' } },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'demo_fixed' } },
        { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'ui://demo/screen-x.html' } },
      ],
      { limiter },
    );
    expect(requests.map(({ limit: _limit, ...rest }) => rest)).toEqual([
      { identity, connectorId: 'demo', calledTools: [], readResources: [] },
      { identity, connectorId: 'demo', calledTools: ['demo_screen_x'], readResources: ['ui://demo/screen-x.html'] },
    ]);
  });

  it('counts a connector whose extras throw as adding nothing', async () => {
    const c = connector(async () => {
      throw new Error('boom');
    });
    expect(await loadExtras(c, identity, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { limiter })).toBeUndefined();
  });

  it('asks the connector even when the hub is busy, and gives it the hub\'s cap for its outside calls', async () => {
    const full = concurrencyLimiter(1);
    let release!: () => void;
    const busy = full.run(() => new Promise<void>((resolve) => (release = resolve)));
    let outside: unknown;
    const c = connector(async (r) => {
      outside = await r.limit(async () => 'called').catch((err: Error) => err.message);
      return { tools: [tool('demo_kept')], cards: [] };
    });
    const extras = await loadExtras(c, identity, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { limiter: full });
    // What the connector keeps in memory is still served; its outside call is refused as busy.
    expect(extras?.tools.map((t) => t.name)).toEqual(['demo_kept']);
    expect(outside).toBe('Hệ thống đang bận, vui lòng thử lại sau ít phút.');
    release();
    await busy;
  });
});
