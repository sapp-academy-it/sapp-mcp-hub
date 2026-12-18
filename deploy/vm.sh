#!/usr/bin/env bash
# Deploys the hub on a VM from this git checkout. Run it as the account that owns the checkout (in the docker group).
#
#   deploy/vm.sh deploy [version]   build and start a version (default: the latest main), then check it
#   deploy/vm.sh rollback           go back to the version that ran well before the last deploy
#   deploy/vm.sh status             version, container state, health
#   deploy/vm.sh logs [lines]       the last lines of the hub log (default 100)
#
# It never prints a value of deploy/.env: a missing setting is named, never shown.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/deploy/.env"
COMPOSE=(docker compose -f "$ROOT/deploy/compose.yaml")
STATE_DIR="$ROOT/.deploy"
GOOD_FILE="$STATE_DIR/good"         # the last version that passed the health check
PREVIOUS_FILE="$STATE_DIR/previous" # the version to roll back to
START_FILE="$STATE_DIR/start"       # what the checkout held before the first deploy
LOCK_DIR="$STATE_DIR/lock"
WAIT_SECONDS="${HUB_DEPLOY_WAIT_SECONDS:-90}"
POLL_SECONDS="${HUB_DEPLOY_POLL_SECONDS:-2}"
ROLLBACK_HINT="Quay lại bản trước: deploy/vm.sh rollback"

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

[[ "$WAIT_SECONDS" =~ ^[0-9]{1,4}$ && "$POLL_SECONDS" =~ ^[0-9]{1,3}$ ]] ||
  fail "HUB_DEPLOY_WAIT_SECONDS và HUB_DEPLOY_POLL_SECONDS phải là số giây."

# The value of one setting of deploy/.env, read the way docker compose reads it, for the script's own use. The file
# is read as text, never run: an optional "export ", one pair of outer quotes, a comment only after a space.
setting() {
  local name="$1" line raw="" value
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$ && "${BASH_REMATCH[2]}" == "$name" ]]; then
      raw="${BASH_REMATCH[3]}"
    fi
  done <"$ENV_FILE"
  value="${raw#"${raw%%[![:space:]]*}"}"
  if [[ "$value" =~ ^\"([^\"]*)\"[[:space:]]*(#.*)?$ || "$value" =~ ^\'([^\']*)\'[[:space:]]*(#.*)?$ ]]; then
    value="${BASH_REMATCH[1]}"
  elif [[ "$raw" =~ ^[[:space:]]+# ]]; then
    value=""
  else
    value="${value%%[[:space:]]#*}"
    value="${value%"${value##*[![:space:]]}"}"
  fi
  printf '%s' "$value"
}

# True when a setting has a value other than spaces.
has_setting() {
  local value
  value="$(setting "$1")"
  [[ -n "${value//[[:space:]]/}" ]]
}

# HUB_CONNECTORS as a sorted, comma-joined list without spaces or empty items.
connectors_listed() { setting HUB_CONNECTORS | tr ',' '\n' | sed 's/[[:space:]]//g; /^$/d' | sort | paste -sd, -; }

# The host port the hub is published on: HUB_PUBLISH_PORT may be "8080" or "127.0.0.1:8080".
published_port() {
  local port
  port="$(setting HUB_PUBLISH_PORT)"
  port="${port##*:}"
  [[ "$port" =~ ^[0-9]{1,5}$ ]] || port=8080
  printf '%s' "$port"
}

check_tools() {
  local tool
  for tool in git docker curl; do
    command -v "$tool" >/dev/null 2>&1 || fail "thiếu lệnh $tool trên VM (xem bước 2 của hướng dẫn)."
  done
  docker compose version >/dev/null 2>&1 || fail "thiếu Docker Compose plugin (lệnh 'docker compose')."
  [[ "$(id -u)" != "0" ]] || fail "đừng chạy bằng root hay sudo; dùng tài khoản giữ thư mục repo (thuộc nhóm docker)."
  docker info >/dev/null 2>&1 ||
    fail "không gọi được Docker (Docker chưa chạy, hoặc tài khoản chưa thuộc nhóm docker: đăng xuất rồi vào lại sau khi thêm)."
}

check_settings() {
  [[ -f "$ENV_FILE" ]] || fail "chưa có deploy/.env (tạo từ deploy/.env.example, xem bước 4 của hướng dẫn)."
  [[ -r "$ENV_FILE" ]] || fail "không đọc được deploy/.env bằng tài khoản này (file thuộc người khác?)."
  local mode
  mode="$(stat -c '%a' "$ENV_FILE")"
  [[ "$mode" =~ ^[0-7]*[0-7]00$ ]] || fail "deploy/.env đang để người khác đọc được (quyền $mode); chạy: chmod 600 deploy/.env"
  local missing=() name connector
  for name in HUB_SHARED_KEY HUB_CONNECTORS; do
    has_setting "$name" || missing+=("$name")
  done
  for connector in $(connectors_listed | tr ',' ' '); do
    for name in $(connector_settings "$connector"); do
      has_setting "$name" || missing+=("$name")
    done
  done
  ((${#missing[@]} == 0)) || fail "deploy/.env thiếu hoặc để trống: ${missing[*]}"
}

check_clean() {
  local changes
  changes="$(git -C "$ROOT" status --porcelain --untracked-files=no)" ||
    fail "git không đọc được thư mục repo (xem lỗi ở trên; thư mục có thể thuộc tài khoản khác)."
  [[ -z "$changes" ]] || fail "thư mục repo có file đã sửa tại chỗ; xem 'git status', bỏ thay đổi rồi chạy lại."
}

take_lock() {
  mkdir -p "$STATE_DIR"
  mkdir "$LOCK_DIR" 2>/dev/null || fail "đang có một lần deploy khác chạy (xóa $LOCK_DIR nếu chắc chắn là không)."
  trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT
}

# The commit of a version name: a branch on GitHub, a tag or a commit.
resolve() {
  local version="$1" commit ref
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
read_record() { [[ -s "$1" ]] && tr -d '[:space:]' <"$1" || true; }

# Waits until /healthz answers ok. Returns 0 when it serves the connectors of deploy/.env, 1 when it never answers,
# 2 when it serves other connectors.
wait_healthy() {
  local port expected served body waited=0
  port="$(published_port)"
  expected="$(connectors_listed)"
  while ((waited <= WAIT_SECONDS)); do
    if body="$(curl -fsS --max-time 5 "http://127.0.0.1:$port/healthz" 2>/dev/null)" && [[ "$body" == *'"status":"ok"'* ]]; then
      served="$(printf '%s' "$body" | sed -n 's/.*"connectors":\[\([^]]*\)\].*/\1/p' | tr -d '"' | tr ',' '\n' | sed '/^$/d' | sort | paste -sd, -)"
      if [[ "$served" != "$expected" ]]; then
        say "Hub chạy nhưng phục vụ connector '$served', khác HUB_CONNECTORS '$expected'." >&2
        return 2
      fi
      say "Hub healthy, connector: $served"
      return 0
    fi
    sleep "$POLL_SECONDS"
    waited=$((waited + (POLL_SECONDS > 0 ? POLL_SECONDS : 1)))
  done
  return 1
}

# Checks out a commit, builds and starts it, then checks it. A failed checkout or build changes nothing that runs.
# `previous` is the version to keep for rollback (written once the new one has built), empty to keep the record as is.
run_version() {
  local target="$1" current="$2" previous="$3" hint="$4" health=0
  git -C "$ROOT" cat-file -e "$target:deploy/vm.sh" 2>/dev/null ||
    fail "phiên bản $(describe "$target") chưa có deploy/vm.sh; hãy deploy bản mới hơn."
  git -C "$ROOT" checkout --quiet --detach "$target" ||
    fail "git không chuyển được sang $(describe "$target") (xem lỗi ở trên); container đang chạy vẫn giữ nguyên."
  say "Đang build $(describe "$target") ..."
  if ! "${COMPOSE[@]}" build; then
    git -C "$ROOT" checkout --quiet --detach "$current" ||
      fail "build thất bại và không trả được thư mục repo về $(describe "$current"); container đang chạy vẫn giữ nguyên."
    fail "build thất bại; container đang chạy vẫn giữ nguyên, thư mục repo đã trả về $(describe "$current")."
  fi
  if [[ -n "$previous" && "$previous" != "$target" ]]; then printf '%s\n' "$previous" >"$PREVIOUS_FILE"; fi
  "${COMPOSE[@]}" up -d || fail "không khởi động được container (xem lỗi ở trên). $hint"
  wait_healthy || health=$?
  if ((health != 0)); then
    "${COMPOSE[@]}" logs --tail 50 hub || true
    if ((health == 2)); then fail "hub phục vụ sai danh sách connector (log ở trên). $hint"; fi
    fail "hub không healthy sau ${WAIT_SECONDS} giây (log ở trên). $hint"
  fi
  printf '%s\n' "$target" >"$GOOD_FILE"
  say "Đang chạy: $(describe "$target")"
}

cmd_deploy() {
  local version="${1:-main}" target current previous
  check_tools
  check_settings
  check_clean
  take_lock
  git -C "$ROOT" fetch --quiet --prune origin || fail "không tải được code từ GitHub (mạng hoặc deploy key); chưa thay đổi gì."
  git -C "$ROOT" fetch --quiet --force --tags origin || fail "không tải được tag từ GitHub; chưa thay đổi gì."
  target="$(resolve "$version")"
  current="$(git -C "$ROOT" rev-parse HEAD)"
  # Roll back to the last version that passed the health check; before any passed, keep the way back already recorded,
  # and on the very first deploy, to what the checkout held.
  [[ -s "$GOOD_FILE" || -s "$START_FILE" ]] || printf '%s\n' "$current" >"$START_FILE"
  previous="$(read_record "$GOOD_FILE")"
  [[ -n "$previous" ]] || previous="$(read_record "$PREVIOUS_FILE")"
  [[ -n "$previous" ]] || previous="$(read_record "$START_FILE")"
  run_version "$target" "$current" "${previous:-$current}" "$ROLLBACK_HINT"
}

cmd_rollback() {
  local previous current
  check_tools
  check_settings
  check_clean
  take_lock
  previous="$(read_record "$PREVIOUS_FILE")"
  [[ -n "$previous" ]] || fail "chưa có lần deploy nào được ghi lại; không có bản trước để quay về."
  [[ "$previous" =~ ^[0-9a-f]{7,40}$ ]] || fail "file ghi bản trước bị hỏng: $PREVIOUS_FILE"
  current="$(git -C "$ROOT" rev-parse HEAD)"
  if [[ "$previous" == "$current" && "$previous" == "$(read_record "$GOOD_FILE")" ]]; then
    fail "bản trước được ghi lại chính là bản đang chạy tốt ($(describe "$previous")); không cần rollback."
  fi
  say "Quay về bản trước: $(describe "$previous")"
  run_version "$previous" "$current" "" "Bản trước cũng không chạy được; deploy một phiên bản cụ thể: deploy/vm.sh deploy <phiên bản>"
  rm -f "$PREVIOUS_FILE"
}

cmd_status() {
  check_tools
  say "Phiên bản: $(describe HEAD)"
  "${COMPOSE[@]}" ps || say "Không đọc được trạng thái container."
  local port=8080 body
  [[ -r "$ENV_FILE" ]] && port="$(published_port)"
  if body="$(curl -fsS --max-time 5 "http://127.0.0.1:$port/healthz" 2>/dev/null)"; then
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
