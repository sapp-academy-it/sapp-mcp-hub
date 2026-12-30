import type { ToolDefinition } from '@sapp-mcp-hub/core';
import type { AppsScriptClient, AppsScriptClientOptions } from '@sapp-mcp-hub/google';
import { describe, expect, it } from 'vitest';
import {
  configurableTalentHubConnector,
  createTalentHubConnector,
  PAGE_ACTION_STATUS_TOOL,
  PAGE_ACTION_TOOL,
  PAGE_TOOL,
  readTalentHubSettings,
  talenthubConnector,
} from '../src/index';

const WEB = 'https://talenthub.example/exec';
const PAGE = '<!doctype html><html><head><title>t</title></head><body>trang</body></html>';

function fakeClient() {
  const calls: { fn: string; params: unknown[] }[] = [];
  const client: AppsScriptClient = {
    async run(fn, params) {
      calls.push({ fn, params });
      return { ok: true, data: { html: PAGE } };
    },
  };
  return { client, calls };
}

describe('what the talenthub connector serves', () => {
  it('serves exactly the two read tools, the page tool and the page action tool, and only the page card, with the trial on', () => {
    const c = createTalentHubConnector({ client: fakeClient().client, webUrl: WEB, pageTrial: true });
    expect(c.tools.map((t) => t.name)).toEqual(['talenthub_jobs', 'talenthub_report', 'talenthub_open_page', 'talenthub_page_action', 'talenthub_page_action_status']);
    expect(c.cards?.map((card) => card.uri)).toEqual(['ui://talenthub/page.html']);
    expect(c.extras).toBeUndefined();
  });

  it('calls nothing it shows a trial: not a tool, not a card, not the card page', async () => {
    const c = createTalentHubConnector({ client: fakeClient().client, webUrl: WEB, pageTrial: true });
    const pages = await Promise.all(c.cards!.map(({ html }) => (typeof html === 'string' ? html : html())));
    const shown = [
      ...c.tools.flatMap((t) => [t.title, t.description]),
      ...c.cards!.flatMap((card) => [card.title, card.description]),
      // The built card script holds Vietnamese letters as \uXXXX: read them back, or the search below sees none.
      ...pages.map((page) => page.replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))),
    ];
    expect(shown).toContain('Trang TalentHub');
    expect(pages[0]).toContain('<title>Trang TalentHub</title>');
    expect(shown.at(-1)).toContain('Mở trong TalentHub');
    expect(shown.filter((text) => /bản thử/i.test(text ?? ''))).toEqual([]);
  });

  it('serves no tool and no card with the trial off', () => {
    const c = createTalentHubConnector({ client: fakeClient().client, webUrl: WEB });
    expect(c.tools).toEqual([]);
    expect(c.cards).toEqual([]);
  });

  it.each([
    'talenthub_list_jobs',
    'talenthub_job_overview',
    'talenthub_overdue_jobs',
    'talenthub_pending_approvals',
    'talenthub_mini_app_data',
    'talenthub_screen_overview',
  ])('has no tool named %s', (name) => {
    const c = createTalentHubConnector({ client: fakeClient().client, webUrl: WEB, pageTrial: true });
    expect(c.tools.some((t) => t.name === name)).toBe(false);
  });

  it('asks TalentHub for the page again on every call: nothing is kept between callers', async () => {
    const fake = fakeClient();
    const c = createTalentHubConnector({ client: fake.client, webUrl: WEB, pageTrial: true });
    const page = c.tools.find((t) => t.name === PAGE_TOOL) as ToolDefinition;
    await page.handler({}, { identity: { email: 'a@sapp.edu.vn' }, connectorId: 'talenthub' });
    await page.handler({}, { identity: { email: 'a@sapp.edu.vn' }, connectorId: 'talenthub' });
    expect(fake.calls.map((call) => call.fn)).toEqual(['mcp_renderPage', 'mcp_renderPage']);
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
    expect(readTalentHubSettings(full)).toEqual({
      ...full,
      TALENTHUB_DEV_MODE: 'false',
      TALENTHUB_TIMEOUT_MS: 30000,
      TALENTHUB_PAGE_TRIAL: 'false',
    });
  });

  it('names every missing variable and none of the given values', () => {
    expect(() => readTalentHubSettings({ GOOGLE_OAUTH_CLIENT_SECRET: 'secret-value' })).toThrow(
      'missing or invalid: TALENTHUB_DEPLOYMENT_ID, TALENTHUB_WEB_URL, GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_REFRESH_TOKEN',
    );
  });

  it.each([
    ['TALENTHUB_WEB_URL', 'javascript:alert(1)'],
    ['TALENTHUB_TIMEOUT_MS', '10'],
    ['TALENTHUB_DEV_MODE', 'yes'],
  ])('refuses an invalid %s', (name, value) => {
    expect(() => readTalentHubSettings({ ...full, [name]: value })).toThrow(`missing or invalid: ${name}`);
  });

  it.each([
    ['TALENTHUB_CACHE_SECONDS', 'abc'],
    ['TALENTHUB_CACHE_SECONDS', ''],
    ['TALENTHUB_APPS_CACHE_SECONDS', '-5'],
    ['TALENTHUB_APPS_CACHE_SECONDS', 'abc'],
  ])('ignores a leftover %s=%j from an older .env, so the hub still starts', (name, value) => {
    const settings = readTalentHubSettings({ ...full, [name]: value });
    expect(name in settings).toBe(false);
  });

  it('the registered connector throws at configure time without settings', () => {
    expect(() => talenthubConnector.configure!({})).toThrow('missing or invalid: TALENTHUB_DEPLOYMENT_ID');
  });

  it('trims spaces around the web address instead of putting them into every link', () => {
    expect(readTalentHubSettings({ ...full, TALENTHUB_WEB_URL: '  https://x.example/exec ' }).TALENTHUB_WEB_URL).toBe(
      'https://x.example/exec',
    );
  });

  it('treats optional variables of spaces only or empty as not set, so the defaults apply', () => {
    expect(readTalentHubSettings({ ...full, TALENTHUB_TIMEOUT_MS: ' ', TALENTHUB_DEV_MODE: '' })).toMatchObject({
      TALENTHUB_TIMEOUT_MS: 30000,
      TALENTHUB_DEV_MODE: 'false',
    });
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
    TALENTHUB_PAGE_TRIAL: 'true',
  };

  function build() {
    const made: AppsScriptClientOptions[] = [];
    const runs: string[] = [];
    const c = configurableTalentHubConnector((options) => {
      made.push(options);
      return {
        async run(fn) {
          runs.push(fn);
          return { ok: true, data: { html: PAGE } };
        },
      };
    });
    const openPage = () => {
      const page = c.tools.find((t) => t.name === PAGE_TOOL) as ToolDefinition;
      return page.handler({}, { identity: { email: 'ta.lead@sapp.edu.vn' }, connectorId: 'talenthub' });
    };
    return { c, made, runs, openPage };
  }

  it('builds its clients from the settings, serves its five tools and opens the page once configured', async () => {
    const t = build();
    t.c.configure!(full);
    expect(t.made).toEqual([
      { deploymentId: 'dep-1', clientId: 'cid', clientSecret: 'secret', refreshToken: 'refresh', devMode: true, timeoutMs: 5000 },
      // The client of page actions: the same account, but waits as long as the hub allows.
      { deploymentId: 'dep-1', clientId: 'cid', clientSecret: 'secret', refreshToken: 'refresh', devMode: true, timeoutMs: 120000 },
    ]);
    expect(t.c.tools.map((tool) => tool.name)).toEqual(['talenthub_jobs', 'talenthub_report', PAGE_TOOL, PAGE_ACTION_TOOL, PAGE_ACTION_STATUS_TOOL]);
    expect(t.c.extras).toBeUndefined();
    await expect(t.openPage()).resolves.toMatchObject({ data: { link: 'https://talenthub.example/exec' } });
    expect(t.runs).toEqual(['mcp_renderPage']);
  });

  it('answers UPSTREAM_FAILED, not a stale page, when a later configure fails', async () => {
    const t = build();
    t.c.configure!(full);
    const page = t.c.tools.find((tool) => tool.name === PAGE_TOOL) as ToolDefinition;
    expect(() => t.c.configure!({})).toThrow('missing or invalid');
    await expect(page.handler({}, { identity: { email: 'a@sapp.edu.vn' }, connectorId: 'talenthub' })).rejects.toMatchObject({
      code: 'UPSTREAM_FAILED',
    });
    expect(t.runs).toEqual([]);
  });

  it('keeps each connector instance separate', () => {
    const configuredOne = build();
    const fresh = build();
    configuredOne.c.configure!(full);
    expect(configuredOne.c.tools.map((tool) => tool.name)).toEqual(['talenthub_jobs', 'talenthub_report', PAGE_TOOL, PAGE_ACTION_TOOL, PAGE_ACTION_STATUS_TOOL]);
    expect(fresh.c.tools).toEqual([]);
  });
});
