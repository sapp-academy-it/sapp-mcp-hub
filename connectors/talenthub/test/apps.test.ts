import { HubError } from '@sapp-mcp-hub/core';
import { describe, expect, it } from 'vitest';
import { messagePage, miniApps, preparePage, readCatalog, screenToolName, staleCache, type Call } from '../src/apps';
import { readTalentHubSettings } from '../src/index';

const OVERVIEW = { id: 'overview', title: 'Tổng quan', description: 'Số liệu.' };
const BRIDGE_START = '<script>window.__SAPP_HUB_APP__={"app":"overview","dataTool":"talenthub_mini_app_data"};</script><script>';

describe('reading TalentHub\'s screen list', () => {
  it('keeps good entries and drops ids that could reach a tool name or page address', () => {
    const hostile = ['../admin', 'a%2Fb', 'Overview', 'tổng-quan', 'a b', '_x', '1abc', 'x'.repeat(32), '', 'a_b'];
    const apps = readCatalog([...hostile.map((id) => ({ id, title: 'T' })), OVERVIEW, { id: 'job-posts', title: 'Tin' }]);
    expect(apps.map((a) => a.id)).toEqual(['overview', 'job-posts']);
  });

  it('drops a repeated id, a missing or blank title and entries of the wrong type, and keeps the first of a pair', () => {
    const apps = readCatalog([
      null,
      'overview',
      42,
      { id: 'a' },
      { id: 'b', title: '   ' },
      { id: 'c', title: 7 },
      { id: 'overview', title: 'Đầu tiên' },
      { id: 'overview', title: 'Thứ hai' },
    ]);
    expect(apps).toEqual([{ id: 'overview', title: 'Đầu tiên', description: '' }]);
  });

  it('caps a huge list at 50 screens and long titles and descriptions', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ id: `s${i}`, title: 'T'.repeat(200), description: 'D'.repeat(2000) }));
    const apps = readCatalog(many);
    expect(apps).toHaveLength(50);
    expect([apps[0]?.title.length, apps[0]?.description.length, apps[49]?.id]).toEqual([80, 500, 's49']);
  });

  it('maps a hyphenated id to a tool name with underscores', () => {
    expect(screenToolName('approval-center')).toBe('talenthub_screen_approval_center');
  });
});

describe('preparing a screen page', () => {
  it('keeps a <meta charset> that opens the head before the bridge, so it stays in the page\'s first bytes', () => {
    const html = preparePage('<!doctype html><html><head>\n  <meta charset="utf-8"><title>x</title></head></html>', OVERVIEW);
    expect(html.startsWith(`<!doctype html><html><head>\n  <meta charset="utf-8">${BRIDGE_START}`)).toBe(true);
  });

  it('puts the bridge right after <head>, and not after a <header> that comes first', () => {
    const html = preparePage('<!doctype html><html><body><header>h</header></body><head lang="vi"></head></html>', OVERVIEW);
    expect(html.startsWith(`<!doctype html><html><body><header>h</header></body><head lang="vi">${BRIDGE_START}`)).toBe(true);
  });

  it('puts the bridge after the doctype when there is no <head>, and first when there is neither', () => {
    expect(preparePage('<!DOCTYPE html><div>x</div>', OVERVIEW).startsWith(`<!DOCTYPE html>${BRIDGE_START}`)).toBe(true);
    expect(preparePage('<div>x</div>', OVERVIEW).startsWith(BRIDGE_START)).toBe(true);
  });

  it('keeps the bridge whole when the page itself holds "</script>" in its body', () => {
    const html = preparePage('<html><head></head><body><script>let s = "</scr" + "ipt>";</script></script></body></html>', OVERVIEW);
    const bridge = html.slice(html.indexOf('<head>') + 6, html.lastIndexOf('<body>'));
    expect(bridge.match(/<\/script>/g)).toHaveLength(2);
    expect(bridge).toMatch(/<\/script>\s*<\/head>$/);
  });

  it('writes a "<" in the screen config as \\u003c so it cannot close the script', () => {
    // An id with "<" cannot come from the catalog; preparePage still must not trust it.
    const html = preparePage('<div></div>', { id: '</script><b>', title: 't', description: '' });
    expect(html.startsWith('<script>window.__SAPP_HUB_APP__={"app":"\\u003c/script>\\u003cb>"')).toBe(true);
  });

  it('refuses an empty page, a page that is not HTML and a page over 1 MB as an upstream failure', () => {
    for (const bad of ['', '   ', '{"html":1}', 'hello', `<p>${'x'.repeat(1_000_000)}</p>`]) {
      expect(() => preparePage(bad, OVERVIEW), bad.slice(0, 20)).toThrow(new HubError('UPSTREAM_FAILED'));
    }
  });

  it('counts the 1 MB limit in bytes, so a page of Vietnamese text near the limit is refused', () => {
    const page = `<p>${'ệ'.repeat(400_000)}</p>`;
    expect(page.length).toBeLessThan(1_000_000);
    expect(() => preparePage(page, OVERVIEW)).toThrow(new HubError('UPSTREAM_FAILED'));
  });

  it('escapes the message of a message page', () => {
    expect(messagePage('<b>"x" & y</b>')).toContain('<p role="status">&#60;b&#62;&#34;x&#34; &#38; y&#60;/b&#62;</p>');
  });
});

describe('the stale cache', () => {
  it('shares one load between concurrent reads of the same key', async () => {
    const cache = staleCache<string>(1000, () => 0);
    let loads = 0;
    let release!: (v: string) => void;
    const load = () => {
      loads++;
      return new Promise<string>((resolve) => (release = resolve));
    };
    const both = Promise.all([cache.get('k', load), cache.get('k', load)]);
    release('v');
    expect(await both).toEqual(['v', 'v']);
    expect(loads).toBe(1);
  });

  it('never stores a failure as a value: within 30 s it fails at once without loading, after that it loads again', async () => {
    let clock = 0;
    let loads = 0;
    const cache = staleCache<string>(1000, () => clock);
    await expect(cache.get('k', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    clock = 29_999;
    await expect(cache.get('k', async () => (loads++, 'up'))).rejects.toThrow(new HubError('UPSTREAM_FAILED'));
    expect(loads).toBe(0);
    clock = 30_000;
    expect(await cache.get('k', async () => (loads++, 'up'))).toBe('up');
    expect(loads).toBe(1);
  });

  it('does not hold the key back after a refusal for one caller or a busy hub', async () => {
    const cache = staleCache<string>(1000, () => 0);
    await expect(cache.get('k', () => Promise.reject(new HubError('NO_PERMISSION')))).rejects.toThrow(new HubError('NO_PERMISSION'));
    await expect(cache.get('k', () => Promise.reject(new HubError('OVERLOADED')))).rejects.toThrow(new HubError('OVERLOADED'));
    expect(await cache.get('k', async () => 'page')).toBe('page');
  });

  it('holds back only the key that failed', async () => {
    const cache = staleCache<string>(1000, () => 0);
    await expect(cache.get('a', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await cache.get('b', async () => 'b1')).toBe('b1');
  });

  it('serves the last good value after its time when the reload fails', async () => {
    let clock = 0;
    const cache = staleCache<string>(1000, () => clock);
    await cache.get('k', async () => 'old');
    clock = 1000;
    expect(await cache.get('k', () => Promise.reject(new Error('down')))).toBe('old');
  });

  it('forgets the oldest key past its size limit', async () => {
    const cache = staleCache<string>(1000, () => 0, 2);
    await cache.get('a', async () => 'a1');
    await cache.get('b', async () => 'b1');
    await cache.get('c', async () => 'c1');
    expect(await cache.get('a', async () => 'a2')).toBe('a2');
    expect(await cache.get('c', async () => 'c2')).toBe('c1');
  });
});

describe('the mini app extras', () => {
  const request = (email: string, calledTools: string[] = [], readResources: string[] = []) => ({
    identity: { email },
    connectorId: 'talenthub',
    calledTools,
    readResources,
    limit: <T>(task: () => Promise<T>) => task(),
  });

  it('answers a screen the request names that does not look like a TalentHub screen with nothing', async () => {
    const call = (async () => ({ apps: [OVERVIEW] })) as unknown as Call;
    const extras = await miniApps({ call, cacheMs: 1000 })(
      request('hm@sapp.edu.vn', ['talenthub_list_jobs_x', 'other_tool'], ['ui://talenthub/jobs-2.html', 'ui://other/screen-a.html']),
    );
    expect(extras.tools.map((t) => t.name)).toEqual(['talenthub_screen_overview', 'talenthub_mini_app_data']);
    expect(extras.cards.map((c) => c.uri)).toEqual(['ui://talenthub/screen-overview.html']);
  });

  it('refuses page parameters over 10 000 characters before asking TalentHub', async () => {
    const asked: string[] = [];
    const call = (async (fn: string) => {
      asked.push(fn);
      return { apps: [OVERVIEW] };
    }) as unknown as Call;
    const extras = await miniApps({ call, cacheMs: 1000 })(request('hm@sapp.edu.vn'));
    const tool = extras.tools.find((t) => t.name === 'talenthub_mini_app_data')!;
    const args = tool.inputSchema.parse({ app: 'overview', action: 'load', params: { q: 'x'.repeat(10_000) } });
    await expect(tool.handler(args, { identity: { email: 'hm@sapp.edu.vn' }, connectorId: 'talenthub' })).rejects.toThrow(
      new HubError('INVALID_INPUT'),
    );
    expect(asked).toEqual(['mcp_listMiniApps']);
  });

  it('refuses a bad action name or a stray argument in the data tool\'s input', async () => {
    const call = (async () => ({ apps: [OVERVIEW] })) as unknown as Call;
    const extras = await miniApps({ call, cacheMs: 1000 })(request('hm@sapp.edu.vn'));
    const schema = extras.tools.find((t) => t.name === 'talenthub_mini_app_data')!.inputSchema;
    expect(schema.safeParse({ app: 'overview', action: '../x' }).success).toBe(false);
    expect(schema.safeParse({ app: 'overview', action: 'load', email: 'admin@sapp.edu.vn' }).success).toBe(false);
    expect(schema.safeParse({ app: 'overview', action: 'load' }).success).toBe(true);
  });
});

describe('the mini app cache setting', () => {
  const base = {
    TALENTHUB_DEPLOYMENT_ID: 'd',
    TALENTHUB_WEB_URL: 'https://talenthub.example/exec',
    GOOGLE_OAUTH_CLIENT_ID: 'c',
    GOOGLE_OAUTH_CLIENT_SECRET: 's',
    GOOGLE_OAUTH_REFRESH_TOKEN: 'r',
  };

  it('defaults to 300 seconds, also when blank, and refuses values under 10 or over 3600', () => {
    expect(readTalentHubSettings(base).TALENTHUB_APPS_CACHE_SECONDS).toBe(300);
    expect(readTalentHubSettings({ ...base, TALENTHUB_APPS_CACHE_SECONDS: ' ' }).TALENTHUB_APPS_CACHE_SECONDS).toBe(300);
    expect(readTalentHubSettings({ ...base, TALENTHUB_APPS_CACHE_SECONDS: '60' }).TALENTHUB_APPS_CACHE_SECONDS).toBe(60);
    for (const bad of ['0', '9', '3601', 'abc']) {
      expect(() => readTalentHubSettings({ ...base, TALENTHUB_APPS_CACHE_SECONDS: bad })).toThrow(
        'missing or invalid: TALENTHUB_APPS_CACHE_SECONDS',
      );
    }
  });
});
