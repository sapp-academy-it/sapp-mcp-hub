---
issue: 3
description: "TalentHub connector, read only: mcp_* contract, Apps Script API adapter, four read tools"
type: task
focus: P1
jira: SAPP-31201
spec: kb/specs/2026-12-17-talenthub-read.md
---

# TalentHub connector, read only

*Recorded in the words of the person who gave the work — 2026-12-17.*

> Đã merge PR #2, làm tiếp SAPP-31201 đi

Type: task · Focus: P1

## What

Jira SAPP-31201, rows P2 and P3 of `kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md`: a `talenthub` connector with
four read tools (list jobs, one job's overview, overdue jobs, approvals waiting for the caller). The tools call
TalentHub's Apps Script functions `mcp_*` through the Apps Script API (`scripts.run`) as a system account, passing the
authenticated user's email; TalentHub applies its own permissions. The PR holds the contract of those functions, the
adapter, the tools and their tests against a fake, plus the hand-over of what the TalentHub side must build.

## Why

It is the first real connector and proves option C of the plan: business rules and permissions stay in TalentHub, the
hub only authenticates, routes and logs.

## Check

`pnpm typecheck && pnpm lint && pnpm test && pnpm build`; the tests run every tool against a fake TalentHub and a fake
Google endpoint. A call against a real copy of TalentHub waits until the TalentHub side has its `mcp_*` functions.
