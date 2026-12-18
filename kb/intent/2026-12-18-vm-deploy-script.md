---
issue: 7
description: "One shell script to build, update, check and roll back the hub on a VM"
type: task
focus: P1
jira: SAPP-31202
spec: kb/specs/2026-12-18-vm-deploy-script.md
---

# VM deploy script

*Recorded in the words of the person who gave the work — 2026-12-18.*

> Trong code bạn nhớ thêm 1 file .sh để tooi trực tiếp vào VM và chạy sh để build nhé

Item 3 of SAPP-31202 (put the hub on the IT VM). The step-by-step guide for preparing the VM (git, a read-only deploy
key, Docker, `deploy/.env`) exists outside the repo; this intent is the script the person runs on the VM once that is
done.

Type: task · Focus: P1

## What

A shell script in the repo that the person runs on the VM, from the repo checkout, to build and start the hub from a
given git version, see whether it is healthy, and go back to the version before when the new one fails. It checks what
it needs first (git, Docker, `deploy/.env` with the required settings) and says plainly what is missing, never printing
a secret.

## Why

Deploying by hand is several commands typed in the right order, each easy to get wrong on a server (wrong branch, a
missing setting, no way back). One script makes every deploy the same and leaves the way back ready.

## Check

`bash -n` and shellcheck on the script, plus tests that run it against fakes of git, docker and curl for each command
and each refusal; a real run on the VM is the person's, after merge.
