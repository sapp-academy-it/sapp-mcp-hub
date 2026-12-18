// Runs deploy/vm.sh for real, with fakes of git, docker, curl, stat and id on PATH that record each call.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Each run starts several bash processes; on Windows that takes seconds.
vi.setConfig({ testTimeout: 60_000 });

const SCRIPT = join(__dirname, '..', '..', '..', 'deploy', 'vm.sh');
const BASH = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const SECRET = 'S3CRET-shared-key-value-0123456789';
const TOKEN = 'refresh-token-value-should-never-print';
const OLD = '0000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const MAIN = '1111111bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const TAG = '2222222ccccccccccccccccccccccccccccccccc';
const BRANCH = '3333333ddddddddddddddddddddddddddddddddd';
const ANCIENT = '4444444eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

const FAKES: Record<string, string> = {
  git: `echo "git $*" >> "$FAKE_LOG"
[[ "$1" == -C ]] && shift 2
case "$1" in
  status) [[ -n "\${FAKE_STATUS_FAIL:-}" ]] && { echo "fatal: detected dubious ownership" >&2; exit 128; }
    [[ -n "\${FAKE_DIRTY:-}" ]] && echo " M apps/hub/src/app.ts"; exit 0 ;;
  cat-file) [[ "$3" == ${ANCIENT}:deploy/vm.sh ]] && exit 128; exit 0 ;;
  fetch) [[ -n "\${FAKE_FETCH_FAIL:-}" ]] && { echo "fatal: Could not read from remote repository." >&2; exit 128; }; exit 0 ;;
  rev-parse)
    [[ "$2" == HEAD ]] && { cat "$FAKE_STATE/head"; exit 0; }
    ref="\${4%"^{commit}"}"
    case "$ref" in
      origin/main) echo ${MAIN} ;;
      refs/tags/v1.0) echo ${TAG} ;;
      origin/release/2026-12) echo ${BRANCH} ;;
      origin/ancient) echo ${ANCIENT} ;;
      ${OLD}|${MAIN}|${TAG}|${BRANCH}) echo "$ref" ;;
      *) exit 1 ;;
    esac ;;
  checkout) [[ -n "\${FAKE_RESTORE_FAIL:-}" && -f "$FAKE_STATE/built" ]] && { echo "error: cannot restore" >&2; exit 1; }
    [[ -n "\${FAKE_CHECKOUT_FAIL:-}" ]] && { echo "error: untracked working tree files would be overwritten" >&2; exit 1; }
    echo "\${@: -1}" > "$FAKE_STATE/head" ;;
  log) ref="\${@: -1}"; [[ "$ref" == HEAD ]] && ref="$(cat "$FAKE_STATE/head")"; echo "\${ref:0:7} subject of \${ref:0:7}" ;;
esac`,
  docker: `echo "docker $*" >> "$FAKE_LOG"
case " $* " in
  *" compose version "*) [[ -n "\${FAKE_NO_COMPOSE:-}" ]] && exit 1; echo "Docker Compose version v2" ;;
  *" info "*) [[ -n "\${FAKE_NO_DAEMON:-}" ]] && { echo "permission denied while trying to connect to the Docker daemon socket" >&2; exit 1; }; exit 0 ;;
  *" up "*) [[ -n "\${FAKE_UP_FAIL:-}" ]] && { echo "Bind for 0.0.0.0:8080 failed: port is already allocated" >&2; exit 1; }; exit 0 ;;
  *" build "*) [[ -n "\${FAKE_INTERRUPT:-}" ]] && { kill -TERM "$PPID"; sleep 1; exit 1; }
    [[ -n "\${FAKE_BUILD_FAIL:-}" ]] && { touch "$FAKE_STATE/built"; echo "build error" >&2; exit 1; }; exit 0 ;;
  *" ps "*) [[ -n "\${FAKE_PS_FAIL:-}" ]] && exit 1; echo "hub   running (healthy)" ;;
  *" logs "*) echo "hub log line" ;;
  *" ps "*) echo "hub   running (healthy)" ;;
esac
exit 0`,
  curl: `echo "curl $*" >> "$FAKE_LOG"
[[ -n "\${FAKE_HEALTH:-}" ]] || exit 7
echo "$FAKE_HEALTH"`,
  stat: `echo "\${FAKE_MODE:-600}"`,
  id: `[[ -n "\${FAKE_ROOT:-}" ]] && echo 0 || echo 1000`,
};

const GOOD_ENV = [
  `HUB_SHARED_KEY=${SECRET}`,
  'HUB_CONNECTORS=example, talenthub',
  'TALENTHUB_DEPLOYMENT_ID=AKfy-test',
  'TALENTHUB_WEB_URL=https://script.google.com/a/macros/sapp.edu.vn/s/x/exec',
  'GOOGLE_OAUTH_CLIENT_ID=id.apps.googleusercontent.com',
  'GOOGLE_OAUTH_CLIENT_SECRET=GOCSPX-test',
  `GOOGLE_OAUTH_REFRESH_TOKEN=${TOKEN}`,
].join('\n');
const HEALTHY = '{"status":"ok","connectors":["example","talenthub"]}';

let dir: string;
const posix = (p: string) => p.replace(/\\/g, '/');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vm-sh-'));
  mkdirSync(join(dir, 'repo', 'deploy'), { recursive: true });
  mkdirSync(join(dir, 'bin'));
  mkdirSync(join(dir, 'state'));
  copyFileSync(SCRIPT, join(dir, 'repo', 'deploy', 'vm.sh'));
  writeFileSync(join(dir, 'repo', 'deploy', '.env'), GOOD_ENV);
  writeFileSync(join(dir, 'state', 'head'), `${OLD}\n`);
  writeFileSync(join(dir, 'log'), '');
  for (const [name, body] of Object.entries(FAKES)) {
    writeFileSync(join(dir, 'bin', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Windows names it Path; a second PATH key would leave which one wins to chance.
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));

function run(args: string[], env: Record<string, string> = {}) {
  // The fakes go first on PATH inside bash: Git for Windows' launcher puts its own folders in front of what it is given.
  const script = posix(join(dir, 'repo', 'deploy', 'vm.sh'));
  const res = spawnSync(BASH, ['-c', 'PATH="$FAKE_BIN:$PATH" exec bash "$0" "$@"', script, ...args], {
    cwd: tmpdir(),
    encoding: 'utf8',
    env: {
      ...baseEnv,
      PATH: process.env[pathKey] ?? '',
      FAKE_BIN: posix(join(dir, 'bin')).replace(/^([A-Za-z]):/, (_m, d: string) => (process.platform === 'win32' ? `/${d.toLowerCase()}` : `${d}:`)),
      FAKE_LOG: posix(join(dir, 'log')),
      FAKE_STATE: posix(join(dir, 'state')),
      FAKE_HEALTH: HEALTHY,
      HUB_DEPLOY_WAIT_SECONDS: '2',
      HUB_DEPLOY_POLL_SECONDS: '0',
      ...env,
    },
  });
  const output = `${res.stdout}${res.stderr}`;
  return { code: res.status, out: res.stdout, err: res.stderr, output };
}
const calls = () => readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').filter(Boolean);
const head = () => readFileSync(join(dir, 'state', 'head'), 'utf8').trim();
const previousFile = () => join(dir, 'repo', '.deploy', 'previous');
const touched = () => calls().filter((c) => / checkout | build| up /.test(`${c} `));

describe('deploy/vm.sh deploy', () => {
  it('deploys the latest main, checks health and connectors, and keeps the old version for rollback', () => {
    const r = run(['deploy']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Hub healthy, connector: example,talenthub\n');
    expect(r.out).toContain('Đang chạy: 1111111 subject of 1111111\n');
    expect(head()).toBe(MAIN);
    expect(readFileSync(previousFile(), 'utf8')).toBe(`${OLD}\n`);
    expect(calls().some((c) => c.endsWith(' fetch --quiet --prune origin'))).toBe(true);
    expect(calls().some((c) => c.endsWith(' fetch --quiet --force --tags origin'))).toBe(true);
    expect(calls().some((c) => c.endsWith('build'))).toBe(true);
    expect(calls().some((c) => c.endsWith('up -d'))).toBe(true);
    expect(r.output).not.toContain(SECRET);
    expect(r.output).not.toContain(TOKEN);
  });

  it.each([
    ['a tag', 'v1.0', TAG],
    ['a branch on GitHub', 'release/2026-12', BRANCH],
    ['a full commit', BRANCH, BRANCH],
  ])('deploys %s', (_kind, version, commit) => {
    const r = run(['deploy', version]);
    expect(r.code).toBe(0);
    expect(head()).toBe(commit);
  });

  it('refuses a version older than this script, before moving the checkout', () => {
    const r = run(['deploy', 'ancient']);
    expect(r.code).toBe(1);
    expect(r.err).toBe('LỖI: phiên bản 4444444 subject of 4444444 chưa có deploy/vm.sh; hãy deploy bản mới hơn.\n');
    expect(touched()).toEqual([]);
  });

  it('says why when git cannot move the checkout, and builds nothing', () => {
    const r = run(['deploy'], { FAKE_CHECKOUT_FAIL: '1' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('LỖI: git không chuyển được sang 1111111 subject of 1111111 (xem lỗi ở trên); container đang chạy vẫn giữ nguyên.\n');
    expect(calls().some((c) => c.endsWith('build'))).toBe(false);
  });

  it('says when the checkout cannot be put back after a failed build', () => {
    const r = run(['deploy'], { FAKE_BUILD_FAIL: '1', FAKE_RESTORE_FAIL: '1' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('LỖI: build thất bại và không trả được thư mục repo về 0000000 subject of 0000000; container đang chạy vẫn giữ nguyên.\n');
  });

  it('says the container could not start, with the rollback command, when compose up fails', () => {
    const r = run(['deploy'], { FAKE_UP_FAIL: '1' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('LỖI: không khởi động được container (xem lỗi ở trên). Quay lại bản trước: deploy/vm.sh rollback\n');
    expect(readFileSync(previousFile(), 'utf8')).toBe(`${OLD}\n`);
  });

  it('takes an empty version as the default, main', () => {
    expect(run(['deploy', '']).code).toBe(0);
    expect(head()).toBe(MAIN);
  });

  it.each(['main; rm -rf /', '$(id)', '../etc', '-x', 'a..b', 'v1 v2'])('refuses the version %j before touching anything', (version) => {
    const r = run(['deploy', version]);
    expect(r.code).toBe(1);
    expect(r.err).toBe('LỖI: tên phiên bản không hợp lệ: chỉ chữ, số, . _ / -\n');
    expect(touched()).toEqual([]);
    expect(head()).toBe(OLD);
  });

  it('refuses a version that is no branch, tag or commit', () => {
    const r = run(['deploy', 'feature-that-does-not-exist']);
    expect(r.code).toBe(1);
    expect(r.err).toBe("LỖI: không tìm thấy phiên bản 'feature-that-does-not-exist' (nhánh, tag hay commit).\n");
    expect(touched()).toEqual([]);
  });

  it('stops before moving the checkout when GitHub cannot be reached', () => {
    const r = run(['deploy'], { FAKE_FETCH_FAIL: '1' });
    expect(r.code).toBe(1);
    // git's own message comes first, then the script's.
    expect(r.err).toBe('fatal: Could not read from remote repository.\nLỖI: không tải được code từ GitHub (mạng hoặc deploy key); chưa thay đổi gì.\n');
    expect(touched()).toEqual([]);
    expect(existsSync(previousFile())).toBe(false);
  });

  it('puts the checkout back and keeps the running container when the build fails', () => {
    const r = run(['deploy'], { FAKE_BUILD_FAIL: '1' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('LỖI: build thất bại; container đang chạy vẫn giữ nguyên, thư mục repo đã trả về 0000000 subject of 0000000.\n');
    expect(head()).toBe(OLD);
    expect(calls().some((c) => c.endsWith('up -d'))).toBe(false);
    expect(existsSync(previousFile())).toBe(false);
  });

  it('prints the hub log and the rollback command when the hub never becomes healthy, without rolling back', () => {
    const r = run(['deploy'], { FAKE_HEALTH: '' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('hub log line\n');
    expect(r.err).toBe('LỖI: hub không healthy sau 2 giây (log ở trên). Quay lại bản trước: deploy/vm.sh rollback\n');
    expect(head()).toBe(MAIN);
    expect(readFileSync(previousFile(), 'utf8')).toBe(`${OLD}\n`);
  });

  it('fails when the hub serves other connectors than HUB_CONNECTORS lists', () => {
    const r = run(['deploy'], { FAKE_HEALTH: '{"status":"ok","connectors":["example"]}' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('hub log line\n');
    expect(r.err).toBe(
      "Hub chạy nhưng phục vụ connector 'example', khác HUB_CONNECTORS 'example,talenthub'.\nLỖI: hub phục vụ sai danh sách connector (log ở trên). Quay lại bản trước: deploy/vm.sh rollback\n",
    );
  });

  it('refuses while another deploy holds the lock', () => {
    mkdirSync(join(dir, 'repo', '.deploy', 'lock'), { recursive: true });
    const r = run(['deploy']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^LỖI: đang có một lần deploy khác chạy/);
    expect(touched()).toEqual([]);
  });

  it('releases the lock when it ends, even after a failure', () => {
    run(['deploy'], { FAKE_FETCH_FAIL: '1' });
    expect(existsSync(join(dir, 'repo', '.deploy', 'lock'))).toBe(false);
  });
});

describe('deploy/vm.sh rollback', () => {
  it('keeps what ran before the first deploy when that deploy was interrupted mid-build', () => {
    expect(run(['deploy'], { FAKE_INTERRUPT: '1' }).code).not.toBe(0);
    expect(head()).toBe(MAIN);
    expect(existsSync(join(dir, 'repo', '.deploy', 'lock'))).toBe(false);
    expect(run(['deploy']).code).toBe(0);
    expect(readFileSync(previousFile(), 'utf8')).toBe(`${OLD}\n`);
  });

  it('refuses to roll back onto the version that is already running well', () => {
    expect(run(['deploy']).code).toBe(0);
    expect(run(['deploy', 'v1.0'], { FAKE_HEALTH: '' }).code).toBe(1);
    expect(run(['deploy']).code).toBe(0);
    const r = run(['rollback']);
    expect(r.code).toBe(1);
    expect(r.err).toBe('LỖI: bản trước được ghi lại chính là bản đang chạy tốt (1111111 subject of 1111111); không cần rollback.\n');
    expect(touched().filter((c) => c.endsWith('build'))).toHaveLength(3);
  });

  it('suggests a named version, not another rollback, when the version rolled back to is not healthy either', () => {
    expect(run(['deploy']).code).toBe(0);
    const r = run(['rollback'], { FAKE_HEALTH: '' });
    expect(r.code).toBe(1);
    expect(r.err).toBe(
      'LỖI: hub không healthy sau 2 giây (log ở trên). Bản trước cũng không chạy được; deploy một phiên bản cụ thể: deploy/vm.sh deploy <phiên bản>\n',
    );
    expect(existsSync(previousFile())).toBe(true);
  });

  it('keeps the last version that ran well when a failed deploy is run again', () => {
    expect(run(['deploy'], { FAKE_HEALTH: '' }).code).toBe(1);
    expect(run(['deploy'], { FAKE_HEALTH: '' }).code).toBe(1);
    const back = run(['rollback']);
    expect(back.code).toBe(0);
    expect(head()).toBe(OLD);
  });

  it('goes back to the last healthy version, not to one that failed in between', () => {
    expect(run(['deploy']).code).toBe(0);
    expect(run(['deploy', 'v1.0'], { FAKE_HEALTH: '' }).code).toBe(1);
    expect(run(['deploy', 'release/2026-12'], { FAKE_HEALTH: '' }).code).toBe(1);
    expect(run(['rollback']).code).toBe(0);
    expect(head()).toBe(MAIN);
  });

  it('does not record the same version as its own way back when it is deployed again', () => {
    expect(run(['deploy']).code).toBe(0);
    expect(run(['deploy']).code).toBe(0);
    expect(readFileSync(previousFile(), 'utf8')).toBe(`${OLD}\n`);
  });

  it('goes back to the version before the last deploy, once', () => {
    expect(run(['deploy']).code).toBe(0);
    const back = run(['rollback']);
    expect(back.code).toBe(0);
    expect(back.out).toContain('Quay về bản trước: 0000000 subject of 0000000\n');
    expect(head()).toBe(OLD);
    const again = run(['rollback']);
    expect(again.code).toBe(1);
    expect(again.err).toBe('LỖI: chưa có lần deploy nào được ghi lại; không có bản trước để quay về.\n');
    expect(head()).toBe(OLD);
  });

  it('says there is nothing to go back to before any deploy', () => {
    const r = run(['rollback']);
    expect(r.code).toBe(1);
    expect(r.err).toBe('LỖI: chưa có lần deploy nào được ghi lại; không có bản trước để quay về.\n');
    expect(touched()).toEqual([]);
  });

  it('refuses a damaged record instead of passing it to git', () => {
    mkdirSync(join(dir, 'repo', '.deploy'));
    writeFileSync(previousFile(), '$(touch pwned)\n');
    const r = run(['rollback']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^LỖI: file ghi bản trước bị hỏng/);
    expect(touched()).toEqual([]);
  });
});

describe('deploy/vm.sh checks before changing anything', () => {
  const refuse = (r: ReturnType<typeof run>, message: string) => {
    expect(r.code).toBe(1);
    expect(r.err).toBe(`LỖI: ${message}\n`);
    expect(touched()).toEqual([]);
    expect(r.output).not.toContain(SECRET);
    expect(r.output).not.toContain(TOKEN);
  };

  it('refuses without the Docker Compose plugin', () => {
    refuse(run(['deploy'], { FAKE_NO_COMPOSE: '1' }), "thiếu Docker Compose plugin (lệnh 'docker compose').");
  });

  it('refuses to run as root', () => {
    refuse(run(['deploy'], { FAKE_ROOT: '1' }), 'đừng chạy bằng root hay sudo; dùng tài khoản giữ thư mục repo (thuộc nhóm docker).');
  });

  it('refuses without deploy/.env', () => {
    rmSync(join(dir, 'repo', 'deploy', '.env'));
    refuse(run(['deploy']), 'chưa có deploy/.env (tạo từ deploy/.env.example, xem bước 4 của hướng dẫn).');
  });

  it.each(['644', '640', '604', '666'])('refuses deploy/.env readable by others (mode %s)', (mode) => {
    refuse(run(['deploy'], { FAKE_MODE: mode }), `deploy/.env đang để người khác đọc được (quyền ${mode}); chạy: chmod 600 deploy/.env`);
  });

  it('names every missing or empty setting, hub and connector ones, without values', () => {
    writeFileSync(
      join(dir, 'repo', 'deploy', '.env'),
      GOOD_ENV.replace(`HUB_SHARED_KEY=${SECRET}`, 'HUB_SHARED_KEY=   ').replace(`GOOGLE_OAUTH_REFRESH_TOKEN=${TOKEN}`, '# GOOGLE_OAUTH_REFRESH_TOKEN='),
    );
    refuse(run(['deploy']), 'deploy/.env thiếu hoặc để trống: HUB_SHARED_KEY GOOGLE_OAUTH_REFRESH_TOKEN');
  });

  it('reads a file with Windows line endings and odd values as text, never running them', () => {
    const odd = `${GOOD_ENV}\nTALENTHUB_TIMEOUT_MS=$(touch pwned) "quoted" \`also\`\n`;
    writeFileSync(join(dir, 'repo', 'deploy', '.env'), odd.replace(/\n/g, '\r\n'));
    const r = run(['deploy']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Hub healthy, connector: example,talenthub\n');
    expect(existsSync(join(tmpdir(), 'pwned'))).toBe(false);
    expect(existsSync(join(dir, 'repo', 'pwned'))).toBe(false);
    expect(r.output).not.toContain(SECRET);
  });

  it('refuses when the Docker daemon cannot be reached by this account', () => {
    refuse(
      run(['deploy'], { FAKE_NO_DAEMON: '1' }),
      'không gọi được Docker (Docker chưa chạy, hoặc tài khoản chưa thuộc nhóm docker: đăng xuất rồi vào lại sau khi thêm).',
    );
  });

  it('refuses when git cannot read the checkout, instead of calling it clean', () => {
    const r = run(['deploy'], { FAKE_STATUS_FAIL: '1' });
    expect(r.code).toBe(1);
    expect(r.err).toBe(
      'fatal: detected dubious ownership\nLỖI: git không đọc được thư mục repo (xem lỗi ở trên; thư mục có thể thuộc tài khoản khác).\n',
    );
    expect(touched()).toEqual([]);
  });

  it.each([
    ['a word', { HUB_DEPLOY_WAIT_SECONDS: 'x' }],
    ['arithmetic', { HUB_DEPLOY_POLL_SECONDS: '1+1' }],
  ])('refuses wait settings that are %s', (_name, env) => {
    refuse(run(['deploy'], env), 'HUB_DEPLOY_WAIT_SECONDS và HUB_DEPLOY_POLL_SECONDS phải là số giây.');
  });

  it('counts a quoted value of only spaces as missing', () => {
    writeFileSync(join(dir, 'repo', 'deploy', '.env'), GOOD_ENV.replace(`HUB_SHARED_KEY=${SECRET}`, 'HUB_SHARED_KEY="   "'));
    refuse(run(['deploy']), 'deploy/.env thiếu hoặc để trống: HUB_SHARED_KEY');
  });

  it('names HUB_CONNECTORS when it is missing', () => {
    writeFileSync(join(dir, 'repo', 'deploy', '.env'), GOOD_ENV.replace('HUB_CONNECTORS=example, talenthub', ''));
    refuse(run(['deploy']), 'deploy/.env thiếu hoặc để trống: HUB_CONNECTORS');
  });

  it('reads quoted values, export lines and the published port the way docker compose does', () => {
    const env = GOOD_ENV.replace('HUB_CONNECTORS=example, talenthub', "export HUB_CONNECTORS='example,talenthub'  # both")
      .replace(`HUB_SHARED_KEY=${SECRET}`, `HUB_SHARED_KEY="${SECRET}"`)
      .concat('\nHUB_PUBLISH_PORT="127.0.0.1:9191"\n');
    writeFileSync(join(dir, 'repo', 'deploy', '.env'), env);
    const r = run(['deploy']);
    expect(r.code).toBe(0);
    expect(calls().some((c) => c.includes('http://127.0.0.1:9191/healthz'))).toBe(true);
    expect(r.output).not.toContain(SECRET);
  });

  it('still checks the connector settings when HUB_CONNECTORS is quoted', () => {
    const env = GOOD_ENV.replace('HUB_CONNECTORS=example, talenthub', 'HUB_CONNECTORS="example,talenthub"').replace(
      `GOOGLE_OAUTH_REFRESH_TOKEN=${TOKEN}`,
      '',
    );
    writeFileSync(join(dir, 'repo', 'deploy', '.env'), env);
    refuse(run(['deploy']), 'deploy/.env thiếu hoặc để trống: GOOGLE_OAUTH_REFRESH_TOKEN');
  });

  it('keeps a # inside a value and counts a comment after the = as empty', () => {
    const env = GOOD_ENV.replace(`HUB_SHARED_KEY=${SECRET}`, 'HUB_SHARED_KEY=#abc#def-0123456789').replace(
      'TALENTHUB_DEPLOYMENT_ID=AKfy-test',
      'TALENTHUB_DEPLOYMENT_ID=   # fill in',
    );
    writeFileSync(join(dir, 'repo', 'deploy', '.env'), env);
    refuse(run(['deploy']), 'deploy/.env thiếu hoặc để trống: TALENTHUB_DEPLOYMENT_ID');
  });

  it('refuses when tracked files were edited in the checkout', () => {
    refuse(run(['deploy'], { FAKE_DIRTY: '1' }), "thư mục repo có file đã sửa tại chỗ; xem 'git status', bỏ thay đổi rồi chạy lại.");
    refuse(run(['rollback'], { FAKE_DIRTY: '1' }), "thư mục repo có file đã sửa tại chỗ; xem 'git status', bỏ thay đổi rồi chạy lại.");
  });
});

describe('deploy/vm.sh status, logs and usage', () => {
  it('shows the version, the container and the health answer, and no setting value', () => {
    const r = run(['status']);
    expect(r.code).toBe(0);
    expect(r.out).toBe(`Phiên bản: 0000000 subject of 0000000\nhub   running (healthy)\nHealthz: ${HEALTHY}\n`);
    expect(touched()).toEqual([]);
  });

  it('still answers when the container state cannot be read', () => {
    const r = run(['status'], { FAKE_PS_FAIL: '1' });
    expect(r.code).toBe(0);
    expect(r.out).toContain('Không đọc được trạng thái container.\n');
  });

  it('says when the hub does not answer', () => {
    expect(run(['status'], { FAKE_HEALTH: '' }).out).toContain('Healthz: không trả lời\n');
  });

  it('prints the hub log, and refuses a line count that is not a number', () => {
    const r = run(['logs', '20']);
    expect(r.code).toBe(0);
    expect(r.out).toBe('hub log line\n');
    expect(calls().some((c) => c.endsWith('logs --tail 20 hub'))).toBe(true);
    const bad = run(['logs', '20; reboot']);
    expect(bad.code).toBe(1);
    expect(bad.err).toBe('LỖI: số dòng log không hợp lệ: 20; reboot\n');
  });

  it('prints its usage for an unknown command', () => {
    const r = run(['destroy']);
    expect(r.code).toBe(2);
    expect(r.out).toBe('Cách dùng: deploy/vm.sh deploy [phiên bản] | rollback | status | logs [số dòng]\n');
  });
});
