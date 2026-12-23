---
issue: 15
description: "Buttons on the page shown by talenthub_open_page work: google.script.run goes through the card and a new app-only tool talenthub_page_action to TalentHub mcp_action"
type: task
spec: kb/specs/2026-12-23-talenthub-page-action.md
focus: P1
---

# TalentHub page buttons work through the MCP

*Recorded in the words of the person who gave the work — 2026-12-23.*

"uk, vaf chir aps dungj khi dungf thoong qua mcp thooi, conf luoongf wwebsite hieenj taij duwx nguyeen" — only for the MCP path; the current website flow stays exactly as is.

"Tamj thowif cuws taapj trung vaof tinhs nawng mcp nhes, dduwngf vas gif car, bạn hãy cho … 1 agent thì triển khai ở source hub này" — for now focus only on the MCP feature, patch nothing else.

Type: task · Focus: P1

## What

A new tool `talenthub_page_action` (`{ fn, params }`), served only with `TALENTHUB_PAGE_TRIAL=true`, callable only by the page or card, calling TalentHub `mcp_action` as the caller from the hub identity. A `google.script.run` shim injected before the page's own scripts, and a card bridge that relays frame messages to the tool and posts the result back. Docs and `kb/current-state.md` updated.

## Why

`talenthub_open_page` returns the web app page, but outside Google `google.script.run` does not exist, so no button works. The TalentHub repo is adding `mcp_action` in parallel.

## Check

`pnpm --filter @sapp-mcp-hub/connector-talenthub test` and the build for touched packages pass; new tests are red on main and green on the head.
