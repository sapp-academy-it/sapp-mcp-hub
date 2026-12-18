---
description: "deploy/vm.sh: deploy a git version of the hub on the VM, check it, roll back, never print a secret"
---

# VM deploy script

Intent: kb/intent/2026-12-18-vm-deploy-script.md

## Goal

1. On the VM, one command builds and starts the hub from a chosen git version (by default the latest `main`) and says
   at the end whether it is healthy. → AC1
2. When the new version fails, one command puts back the version that ran before. → AC2
3. Before changing anything, the script says plainly what is missing (a tool, the settings file, a required setting,
   local edits in the checkout) and stops. → AC3
4. The script shows what runs now (version, container state, health) and the recent log, without a secret. → AC4

## Constraints

- One bash script in the repo, run from the repo checkout on an Ubuntu VM; it needs only git, Docker with the compose
  plugin and curl, which the VM guide installs. No new service, no change to the image or the compose file.
- It never prints, logs or copies a value of `deploy/.env`; when a setting is missing it names the setting only.
- It never edits `deploy/.env`, never commits, never pushes, never deletes a branch, never changes files tracked by git
  other than moving the checkout to the version asked for.
- It does not run with sudo for the hub itself; the person runs it as the account that owns the checkout and is in
  the `docker` group.
- Messages are in Vietnamese, one line each, so the person can paste them when asking for help.

## Acceptance criteria

1. When the person runs the deploy command with no version, then the checkout moves to the latest `main` from GitHub,
   the image is rebuilt, the container restarts, and the script waits until `/healthz` answers and prints the version
   now running and "healthy", exit 0. → AC1
2. When the person names a version (a tag, a branch or a commit), then that version is deployed the same way. → AC1
3. When the hub does not become healthy within the wait, then the script prints the last lines of the hub log, says how
   to roll back, and exits non-zero; it does not roll back by itself. → AC1, AC2
4. When the person runs the rollback command after a deploy, then the version that ran before that deploy is checked
   out, rebuilt and started, and checked the same way; with no earlier deploy recorded it says so and changes nothing. → AC2
5. When git, docker, the compose plugin or curl is missing, or `deploy/.env` is missing, readable by others, or lacks
   `HUB_SHARED_KEY` or `HUB_CONNECTORS`, or a listed connector lacks one of its required settings, then the script names
   what is missing and stops before touching the checkout or the container. → AC3
6. When the checkout has local edits to tracked files, then the deploy and rollback commands refuse and say so. → AC3
7. When the person runs the status command, then it prints the git version, the container state, the health answer
   and the enabled connectors; the log command prints the recent hub log. Neither prints a setting value. → AC4

## Risks to cover

1. A version name that is not a tag, branch or commit, or one holding shell characters (`main; rm -rf /`, `$(id)`):
   refused, nothing runs.
2. A failed `git fetch` (no network, deploy key refused): stops before the checkout moves.
3. A build failure: the container that was running keeps running; the script says the build failed.
4. `deploy/.env` with a value that looks like a command or holds `$`, quotes or spaces: only names are read, nothing is
   evaluated or printed.
5. `deploy/.env` with Windows line endings or a setting present but empty: an empty setting counts as missing.
6. Rollback run twice, or before any deploy.
7. Two deploys at the same time on one VM: the second refuses while the first runs.
8. The script run from another directory: it finds the repo from its own location.
9. A health check that never answers: the wait ends, the script fails with the log, no endless loop.

## To clarify

none. The owner approved the spec with its recommendations ("Duyệt spec, làm theo đề xuất, code đi"): the script is
`deploy/vm.sh` with `deploy [version]`, `rollback`, `status`, `logs`; the deploy checks `/healthz` and the served
connectors, and calls no tool.

Learned while building (no AC changed): "the version that ran before" is kept as the last version that passed the
health check, so retrying a failed deploy, or deploying the same version again, never replaces the way back; the
script reads `deploy/.env` the way compose does (optional `export`, outer quotes, a comment only after a space).
