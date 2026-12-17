import { spawn } from 'node:child_process';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));

// The developer's own hub settings must not leak into the child: each test sets exactly what it checks.
const CLEAN_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(HUB_|TALENTHUB_|GOOGLE_OAUTH_|PORT$)/.test(name)),
);

let blocker: Server | undefined;
afterEach(() => {
  blocker?.close();
  blocker = undefined;
});

function runMain(env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', MAIN], { env: { ...CLEAN_ENV, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill(), 15000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

describe('hub process start', () => {
  it('exits with code 1 and says why when the port is already taken, instead of reporting started', async () => {
    blocker = createServer();
    // Same address family as the hub's own listen (no host), so the two really collide.
    await new Promise<void>((resolve) => blocker!.listen(0, resolve));
    const port = (blocker.address() as AddressInfo).port;
    const result = await runMain({ HUB_SHARED_KEY: 'test-shared-key-0123456789', HUB_CONNECTORS: 'example', PORT: String(port) });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`Cannot listen on port ${port}:`);
    expect(result.stdout).not.toContain('"kind":"started"');
  }, 20000);

  it('exits with code 1 and lists the problem when the shared key is missing', async () => {
    const result = await runMain({ HUB_SHARED_KEY: '' });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('HUB_SHARED_KEY');
  }, 20000);

  it('exits with code 1 naming the missing TalentHub variables when talenthub is enabled without them', async () => {
    const result = await runMain({ HUB_SHARED_KEY: 'test-shared-key-0123456789', HUB_CONNECTORS: 'talenthub', PORT: '1' });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Connector settings are invalid:');
    expect(result.stderr).toContain(
      '- talenthub: missing or invalid: TALENTHUB_DEPLOYMENT_ID, TALENTHUB_WEB_URL, GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN',
    );
  }, 20000);

  it('starts with only the example connector and no TalentHub settings', async () => {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, resolve));
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const child = spawn(process.execPath, ['--import', 'tsx', MAIN], {
      env: { ...CLEAN_ENV, HUB_SHARED_KEY: 'test-shared-key-0123456789', HUB_CONNECTORS: 'example', PORT: String(port) },
    });
    const started = await new Promise<string>((resolve) => {
      let out = '';
      const timer = setTimeout(() => resolve(out), 15000);
      child.stdout.on('data', (chunk) => {
        out += chunk;
        if (out.includes('"kind":"started"')) {
          clearTimeout(timer);
          resolve(out);
        }
      });
    });
    child.kill();
    expect(started).toContain('"connectors":["example"]');
  }, 20000);
});
