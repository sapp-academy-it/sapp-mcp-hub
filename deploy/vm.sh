#!/usr/bin/env bash
# Deploys the hub on a VM from this git checkout. Run it as the account that owns the checkout (in the docker group).
#
#   deploy/vm.sh deploy [version]   build and start a version (default: the latest main), then check it
#   deploy/vm.sh rollback           go back to the version that ran before the last deploy
#   deploy/vm.sh status             version, container state, health, connectors
#   deploy/vm.sh logs [lines]       the last lines of the hub log (default 100)
#
# It never prints a value of deploy/.env: a missing setting is named, never shown.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/deploy/.env"
COMPOSE=(docker compose -f "$ROOT/deploy/compose.yaml")
STATE_DIR="$ROOT/.deploy"
PREVIOUS_FILE="$STATE_DIR/previous"
LOCK_DIR="$STATE_DIR/lock"
WAIT_SECONDS="${HUB_DEPLOY_WAIT_SECONDS:-90}"
POLL_SECONDS="${HUB_DEPLOY_POLL_SECONDS:-2}"

# Settings each connector needs besides the hub's own; the hub checks them again when it starts.
connector_settings() {
  case "$1" in
    talenthub) echo "TALENTHUB_DEPLOYMENT_ID TALENTHUB_WEB_URL GOOGLE_OAUTH_CLIENT_ID GOOGLE_OAUTH_CLIENT_SECRET GOOGLE_OAUTH_REFRESH_TOKEN" ;;
    *) echo "" ;;
  esac
}

say() { printf '%s\n' "$*"; }
fail() {
  printf 'LỖI: %s\n' "$*" >&2
  exit 1
}

# The value of one setting of deploy/.env, for the script's own use. The file is read as text, never run.
setting() {
  local name="$1" line value=""
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    if [[ "$line" == "$name="* ]]; then value="${line#*=}"; fi
  done <"$ENV_FILE"
  value="${value%%#*}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "$value"
}

check_tools() {
  local tool
  for tool in git docker curl; do
    command -v "$tool" >/dev/null 2>&1 || fail "thiếu lệnh $tool trên VM (xem bước 2 của hướng dẫn)."
  done
  docker compose version >/dev/null 2>&1 || fail "thiếu Docker Compose plugin (lệnh 'docker compose')."
  [[ "$(id -u)" != "0" ]] || fail "đừng chạy bằng root hay sudo; dùng tài khoản giữ thư mục repo (thuộc nhóm docker)."
}

check_settings() {
  [[ -f "$ENV_FILE" ]] || fail "chưa có deploy/.env (tạo từ deploy/.env.example, xem bước 4 của hướng dẫn)."
  local mode
  mode="$(stat -c '%a' "$ENV_FILE")"
  [[ "$mode" =~ ^[0-7]*[0-7]00$ ]] || fail "deploy/.env đang để người khác đọc được (quyền $mode); chạy: chmod 600 deploy/.env"
  local missing=() name connector
  for name in HUB_SHARED_KEY HUB_CONNECTORS; do
    [[ -n "$(setting "$name")" ]] || missing+=("$name")
  done
  IFS=',' read -r -a connectors <<<"$(setting HUB_CONNECTORS)"
  for connector in "${connectors[@]}"; do
    connector="${connector//[[:space:]]/}"
    for name in $(connector_settings "$connector"); do
      [[ -n "$(setting "$name")" ]] || missing+=("$name")
    done
  done
  ((${#missing[@]} == 0)) || fail "deploy/.env thiếu hoặc để trống: ${missing[*]}"
}

check_clean() {
  [[ -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]] ||
    fail "thư mục repo có file đã sửa tại chỗ; xem 'git status', bỏ thay đổi rồi chạy lại."
}

take_lock() {
  mkdir -p "$STATE_DIR"
  mkdir "$LOCK_DIR" 2>/dev/null || fail "đang có một lần deploy khác chạy (xóa $LOCK_DIR nếu chắc chắn là không)."
  trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT
}

# The commit of a version name: a branch on GitHub, a tag or a commit.
resolve() {
  local version="$1" commit
  [[ "$version" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ && "$version" != *..* ]] || fail "tên phiên bản không hợp lệ: chỉ chữ, số, . _ / -"
  for ref in "origin/$version" "refs/tags/$version" "$version"; do
    if commit="$(git -C "$ROOT" rev-parse --verify --quiet "$ref^{commit}")"; then
      printf '%s' "$commit"
      return 0
    fi
  done
  fail "không tìm thấy phiên bản '$version' (nhánh, tag hay commit)."
}

describe() { git -C "$ROOT" log -1 --format='%h %s' "$1"; }

# Waits until /healthz answers ok and serves the connectors of deploy/.env.
wait_healthy() {
  local port expected served body waited=0
  port="$(setting HUB_PUBLISH_PORT)"
  port="${port:-8080}"
  expected="$(setting HUB_CONNECTORS | tr -d '[:space:]' | tr ',' '\n' | sort | paste -sd, -)"
  while ((waited <= WAIT_SECONDS)); do
    if body="$(curl -fsS --max-time 5 "http://127.0.0.1:$port/healthz" 2>/dev/null)" && [[ "$body" == *'"status":"ok"'* ]]; then
      served="$(printf '%s' "$body" | sed -n 's/.*"connectors":\[\([^]]*\)\].*/\1/p' | tr -d '"' | tr ',' '\n' | sort | paste -sd, -)"
      [[ "$served" == "$expected" ]] || fail "hub chạy nhưng phục vụ connector '$served', khác HUB_CONNECTORS '$expected'."
      say "Hub healthy, connector: $served"
      return 0
    fi
    sleep "$POLL_SECONDS"
    waited=$((waited + POLL_SECONDS))
    ((POLL_SECONDS > 0)) || waited=$((waited + 1))
  done
  return 1
}

# Checks out a commit, builds and starts it. On a failed build the checkout goes back and the running container stays.
# With record=yes the version that ran before is kept for rollback, once the new one has built.
run_version() {
  local target="$1" current="$2" record="$3"
  git -C "$ROOT" checkout --quiet --detach "$target"
  say "Đang build $(describe "$target") ..."
  if ! "${COMPOSE[@]}" build; then
    git -C "$ROOT" checkout --quiet --detach "$current"
    fail "build thất bại; container đang chạy vẫn giữ nguyên, thư mục repo đã trả về $(describe "$current")."
  fi
  if [[ "$record" == yes ]]; then printf '%s\n' "$current" >"$PREVIOUS_FILE"; else rm -f "$PREVIOUS_FILE"; fi
  "${COMPOSE[@]}" up -d
  if ! wait_healthy; then
    "${COMPOSE[@]}" logs --tail 50 hub || true
    fail "hub không healthy sau ${WAIT_SECONDS} giây (log ở trên). Quay lại bản trước: deploy/vm.sh rollback"
  fi
  say "Đang chạy: $(describe "$target")"
}

cmd_deploy() {
  local version="${1:-main}" target current
  check_tools
  check_settings
  check_clean
  take_lock
  git -C "$ROOT" fetch --quiet --prune --tags origin || fail "không tải được code từ GitHub (mạng hoặc deploy key); chưa thay đổi gì."
  target="$(resolve "$version")"
  current="$(git -C "$ROOT" rev-parse HEAD)"
  run_version "$target" "$current" yes
}

cmd_rollback() {
  local previous current
  check_tools
  check_settings
  check_clean
  take_lock
  [[ -s "$PREVIOUS_FILE" ]] || fail "chưa có lần deploy nào được ghi lại; không có bản trước để quay về."
  previous="$(tr -d '[:space:]' <"$PREVIOUS_FILE")"
  [[ "$previous" =~ ^[0-9a-f]{7,40}$ ]] || fail "file ghi bản trước bị hỏng: $PREVIOUS_FILE"
  current="$(git -C "$ROOT" rev-parse HEAD)"
  say "Quay về bản trước: $(describe "$previous")"
  run_version "$previous" "$current" no
}

cmd_status() {
  check_tools
  say "Phiên bản: $(describe HEAD)"
  "${COMPOSE[@]}" ps
  local port body
  port="$( [[ -f "$ENV_FILE" ]] && setting HUB_PUBLISH_PORT || true)"
  if body="$(curl -fsS --max-time 5 "http://127.0.0.1:${port:-8080}/healthz" 2>/dev/null)"; then
    say "Healthz: $body"
  else
    say "Healthz: không trả lời"
  fi
}

cmd_logs() {
  local lines="${1:-100}"
  [[ "$lines" =~ ^[0-9]{1,5}$ ]] || fail "số dòng log không hợp lệ: $lines"
  check_tools
  "${COMPOSE[@]}" logs --tail "$lines" hub
}

case "${1:-}" in
  deploy) shift; cmd_deploy "$@" ;;
  rollback) cmd_rollback ;;
  status) cmd_status ;;
  logs) shift; cmd_logs "$@" ;;
  *)
    say "Cách dùng: deploy/vm.sh deploy [phiên bản] | rollback | status | logs [số dòng]"
    exit 2
    ;;
esac
