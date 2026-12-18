---
issue: 5
description: "TalentHub MCP App card: a job overview card in the chat, with an Open in TalentHub button"
type: task
focus: P1
jira: SAPP-31202
spec: kb/specs/2026-12-18-talenthub-jobs-card.md
---

# TalentHub job overview card (MCP App)

*Recorded in the words of the person who gave the work — 2026-12-18.*

> Mục 2, làm được đó, vì tôi đã thấy repo đó làm với các phần kahcs rồi, có điền được các thứ thông qua header, body, ... nên việc của repo đó thì bạn chỉ cần note lại thôi, k cần lo
>
> Ta sẽ làm mục 1 và 3 nhé

Item 1 of that answer is the MCP App card of Jira SAPP-31202 ("Thẻ MCP App tổng quan tin (`ui://`), mượn style của
TalentHub, có nút \"Mở trong TalentHub\""); item 3, the VM deployment, is a separate intent.

Type: task · Focus: P1

## What

Row P5 of `kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md`: an MCP App card for the `talenthub` connector. When a
TalentHub read tool answers, a host that supports MCP Apps (SAPP Copilot, LibreChat with `mcpSettings.apps`) shows a
card in the chat: the jobs with their status, headcount and days left, styled like TalentHub, and an "Open in
TalentHub" button that opens the TalentHub web app. A host without MCP Apps keeps getting today's text answer.

## Why

Reading a list of jobs as chat text is slow; a card shows the same answer at a glance and sends the user to TalentHub
to act, which keeps every write in TalentHub. It needs nothing from the VM or from Copilot to be built and tested, so it
can go ahead while the deployment (item 3) waits on infrastructure.

Noted, not this intent's work: the SAPP Copilot fork can pass the user's identity to the hub in a header (the user has
seen it do so for other integrations); its configuration is done on the Copilot side.

## Check

`pnpm typecheck && pnpm lint && pnpm test && pnpm build`; tests show the tools announce the card and the card resource
is served; the card is shown once in a local MCP Apps host against the TalentHub test copy.
