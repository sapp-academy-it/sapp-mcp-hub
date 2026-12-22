---
issue: 11
description: "Trial: show the TalentHub web app page (mcp_renderPage HTML, scoped to the caller) as an MCP App card in the chat"
type: task
focus: P1
spec: kb/specs/2026-12-22-talenthub-page-card.md
---

# TalentHub page card (trial, mcp_renderPage)

*Recorded in the words of the person who gave the work — 2026-12-22.*

> okay gửi tôi 1 mesage, tôi sẽ mở 1 sesion chat ở source đó, tạm thời sẽ viết thêm 1 api ở source đó để trả ra toàn bộ html, bạn hiểu ý tôi không?
>
> cách 1 thử xem
>
> Check source  C:\Users\sapp\code\hr\sapp-talenthub-test>  hiện tại đi, đã có api để trả html ròi đó, bạn đọc và ghép ào source sapp-mcp-hub nhé

"Cách 1" is the option of returning the whole TalentHub web app page as HTML, chosen after the risks were named: the
page then carries candidate data the hub cannot filter, and outside Google `google.script.run` does not work, so only
the data embedded in the page shows. TalentHub's side is done: `mcp_renderPage` in `apps-script/B20_McpTrangWeb.gs`
of the TalentHub test repo (commit `f2903dd`), callable only by the hub's system account, only in `che_do = THU`,
page built for `caller`, one `nhat_ky` line per call.

Type: task · Focus: P1

## What

The `talenthub` connector gets a trial tool that calls `mcp_renderPage` with the chatting user as `caller` and shows
the returned page in a host that supports MCP Apps. The page's HTML reaches the card only, never the model's context,
because it contains candidate names. A host without MCP Apps gets a short text answer with the TalentHub link.

## Why

To see how the TalentHub page looks and behaves inside SAPP Copilot before the JSON contract (`mcp_*` functions,
CONTRACT.md version 1) is built on the TalentHub side. TalentHub already serves the function, so the hub is the only
missing piece.

## Check

`pnpm typecheck && pnpm lint && pnpm test && pnpm build`; tests show the tool's text answer carries no page HTML and the
card receives it; the card is shown once in a local MCP Apps host against the TalentHub test copy.
