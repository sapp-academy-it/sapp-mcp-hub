import { spawn } from 'node:child_process';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));

let blocker: Server | undefined;
afterEach(() => {
  blocker?.close();
  blocker = undefined;
});

function runMain(env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', MAIN], { env: { ...process.env, ...env } });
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
    const result = await runMain({ HUB_SHARED_KEY: 'test-shared-key-0123456789', PORT: String(port) });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`Cannot listen on port ${port}:`);
    expect(result.stdout).not.toContain('"kind":"started"');
  }, 20000);

  it('exits with code 1 and lists the problem when the shared key is missing', async () => {
    const result = await runMain({ HUB_SHARED_KEY: '' });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('HUB_SHARED_KEY');
  }, 20000);
});
