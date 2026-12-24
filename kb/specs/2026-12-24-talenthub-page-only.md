---
description: "The TalentHub connector serves only talenthub_open_page and talenthub_page_action; the four v1 data tools, the jobs card, the per-screen mini apps and their settings go"
---

# TalentHub connector: the page only

Intent: kb/intent/2026-12-24-talenthub-page-only.md

## Goal

1. In SAPP Copilot the model no longer sees TalentHub tools that always fail: the TalentHub tool list holds only
   `talenthub_open_page` and the card-only `talenthub_page_action`. → AC1
2. The page and its buttons keep working exactly as today, in chat and in App Hub. → AC2
3. The docs describe only what the connector serves, and settings that no longer do anything are gone. → AC3

## Constraints

- Compatibility: `talenthub_open_page`, `talenthub_page_action`, their card, the page token, the 120 s action client
  and `TALENTHUB_PAGE_TRIAL` behave as today. The hub core, the example connector and the identity rules do not change.
- Compatibility: a leftover `TALENTHUB_CACHE_SECONDS` or `TALENTHUB_APPS_CACHE_SECONDS` in an existing `.env` does
  not stop the hub from starting; it is simply ignored.
- Security: nothing new reaches the model; the page still goes to the card only.
- The TalentHub side needs no change; the functions the hub stops calling never existed there.

## Acceptance criteria

1. When a caller lists the TalentHub connector's tools with the page trial on, then they are exactly
   `talenthub_open_page` and `talenthub_page_action`, and no `talenthub_screen_*` or `talenthub_mini_app_data` appears,
   for any caller; with the trial off the connector offers no tools at all. → AC1
2. When a caller calls a removed tool name (`talenthub_list_jobs`, `talenthub_job_overview`, `talenthub_overdue_jobs`,
   `talenthub_pending_approvals`, `talenthub_mini_app_data`, a `talenthub_screen_*` name), then the call is refused as an
   unknown tool and TalentHub is not asked anything. → AC1
3. When the TalentHub connector lists its tools, then TalentHub is not asked anything (no per-caller list is fetched). → AC1
4. When `talenthub_open_page` is called, then the page, its link and its token reach the card as today; when the card
   runs a button through `talenthub_page_action`, then it runs as today. → AC2
5. When the connector lists its resources, then only the page card is listed (no jobs card, no mini-app pages). → AC2
6. When the README, `connectors/talenthub/README.md`, `CONTRACT.md` and `deploy/.env.example` are read, then they describe
   only `mcp_renderPage` and `mcp_action` and the settings still read; `kb/current-state.md` says the same. → AC3

## Risks to cover

1. A removed tool name called directly, with valid-looking arguments: unknown tool, no TalentHub call, one REFUSED
   audit line as for any unknown tool today.
2. A `talenthub_screen_<id>` name for an id that used to exist: unknown tool.
3. A `resources/read` of the old jobs card uri or a mini-app page uri: not found, no TalentHub call.
4. `.env` with the two removed settings set to odd values (`abc`, empty): the hub still starts.
5. The page card still renders its link safely after the code it shared with the jobs card moves.
6. Page trial off: the connector lists no tools and still starts and reports in `/healthz`.

## To clarify

1. With the page trial off, the TalentHub connector serves no tool at all. Recommendation: keep it so; the trial switch
   is what allows candidate data to show in a card, and an empty connector is honest. Dropping the switch would be a
   separate decision.
2. The read tools for the model (direction B, through `mcp_action`) come in the next PR with their own spec; this one
   only removes. Recommendation: keep them apart, so this PR can merge and deploy at once.
