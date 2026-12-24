---
issue: 19
description: "The TalentHub connector serves only the page (talenthub_open_page) and its button tool; the four data tools and the per-screen mini-app tools, which call TalentHub functions that do not exist, are removed"
type: task
focus: P1
spec: kb/specs/2026-12-24-talenthub-page-only.md
---

# TalentHub connector: the page only

*Recorded in the words of the person who gave the work — 2026-12-24.*

> Có một số mcp lỗ hả, hay là nguyên nhan gì đây?

> hình như ta đã chốt, sẽ không dùng lẻ các func mcp_*, mà là thông qua 1 hàm mcp_action nhỉ? và đã triển khai rồi

> Làm theo hướng 1 thì vãn sẽ dùng được các mcp và mcp app nhỉ

> okay làm đi

Type: task · Focus: P1

## What

The TalentHub connector lists and serves only `talenthub_open_page` (the TalentHub page as an MCP App card) and
`talenthub_page_action` (the page's buttons, through TalentHub's `mcp_action`). The four data tools
(`talenthub_list_jobs`, `talenthub_job_overview`, `talenthub_overdue_jobs`, `talenthub_pending_approvals`) and the
per-screen mini-app tools (`talenthub_screen_*`, `talenthub_mini_app_data`) are removed, with what serves only them,
and the docs stop describing the v1 per-function contract.

## Why

In SAPP Copilot the model picks the data tools and gets "Hệ thống nguồn đang lỗi" every time: they call
`mcp_listJobs`, `mcp_jobOverview`, `mcp_overdueJobs`, `mcp_pendingApprovals`, and the mini-app tools call
`mcp_listMiniApps`, `mcp_miniAppPage`, `mcp_miniAppData`; TalentHub has none of them (its main has only
`mcp_renderPage` and `mcp_action`). The owner decided TalentHub opens one entry for actions, `mcp_action`, instead of
one `mcp_*` function per need; it is built. Direction 1 of the two offered: remove the dead tools now; a model-facing
read path over `mcp_action` is a later, separate decision.

## Check

`tools/list` on the TalentHub connector returns exactly `talenthub_open_page` and `talenthub_page_action` (the
latter only with the page trial on); calling a removed tool name is refused as unknown; opening the page and a page
action still work; the whole test suite passes.
