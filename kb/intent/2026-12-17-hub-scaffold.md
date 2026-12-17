---
issue: 1
description: "Scaffold sapp-mcp-hub: hub server, shared core, connector template with a ping tool, Docker and CI"
type: task
focus: P1
jira: SAPP-31200
plan: kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md#P1
---

# Scaffold the MCP hub and its connector template

*Recorded in the words of the person who gave the work — 2026-12-17.*

> Mục tiêu trước mắt thì đây là repo để deploy MCP Server trung gian nối tiếp Copilot Libra và TalentHub của HR, sau này
> sẽ là trung gian của SAPP Coplilot với các app của các phòng ban khác nữa, nên bạn hãy dựng cấu trúc cho chuẩn.

> Bây giờ bạn triển khai sub-task 31200 chưa, code đi.

Type: task · Focus: P1

## What

Rows P1 and P6 of `kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md` (Jira SAPP-31200): a TypeScript pnpm workspace
with `apps/hub` (one process, one MCP endpoint per connector at `/mcp/<connector>`, `/healthz`), `packages/core`
(identity from a shared key and a user email header, error codes, audit log without personal data, load limits, the
connector contract), a connector template with a `ping` tool, Dockerfile, compose, `.env.example`, CI that runs
typecheck, lint, test and build, and a guide to add a connector. No TalentHub code yet.

## Why

Every later row (TalentHub connector, deployment, MCP App) builds on this frame, and other departments will add their
connectors to it, so the extension point must be fixed before the first real connector.

## Check

`pnpm install && pnpm typecheck && pnpm lint && pnpm test && pnpm build`, then `docker compose -f deploy/compose.yaml up`
and an MCP client calls `ping` on `/mcp/example` with the shared key; without the key it is refused.
