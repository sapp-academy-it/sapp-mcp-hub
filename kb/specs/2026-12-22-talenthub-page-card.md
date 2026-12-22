---
description: "Trial tool and card that show the TalentHub web app page (mcp_renderPage), built for the chatting user, inside the chat"
---

# TalentHub page card (trial)

Intent: kb/intent/2026-12-22-talenthub-page-card.md

## Goal

1. A user who asks Copilot to open TalentHub sees, in a host that supports MCP Apps, the TalentHub web app page as
   TalentHub builds it for that user: the jobs and applications their role lets them see. → AC1
2. The page, which holds candidate names, reaches the card only: the model's context gets a short line and the
   TalentHub link, never the page. → AC2
3. Nothing else changes: the four TalentHub read tools and their card answer as today, a failure shows the hub's
   usual message, and a host without MCP Apps gets the short line with the link. → AC3

## Constraints

- The page goes only to the card (the result's `_meta`), never into the text content or the structured content of
  the result, and never into the audit line or any log.
- The page is TalentHub's own code and runs in the card, isolated from the host: it cannot reach the host's bridge
  or the card's own document, and the card does not act on messages from it. What needs `google.script.run`
  (buttons, loading more) does not work; that is accepted for the trial.
- The call goes through the same system account, Apps Script client and time limit as the other TalentHub tools;
  the caller sent is the identity the hub authenticated, never a value from the tool's arguments.
- `mcp_renderPage` is a trial function outside contract version 1: the four `mcp_*` functions and their checks do
  not change. CONTRACT.md names it as a trial with its call and answer.
- No new service, port or secret: the tool and card ship in the hub image like the jobs card.
- TalentHub refuses the call outside `che_do = THU`; the hub does not need to check that itself.

## Acceptance criteria

1. When the `talenthub` connector is served, then the trial tool is listed, read-only, announcing its own card
   resource, and that resource is served as an MCP App page that holds no data. → AC1
2. When a user with a TalentHub role calls the tool, then TalentHub is asked with that user's email as `caller`, and
   the card shows the page TalentHub returned. → AC1
3. When the tool answers, then its text content is one line in Vietnamese with the TalentHub link, its structured
   content holds no HTML, and only `_meta` carries the page. → AC2
4. When the page in the card runs a script, then the script cannot read the card's document or post to the host;
   the card shows the page and nothing the page sends changes the card. → AC2
5. When TalentHub answers `NO_PERMISSION` or `INVALID_INPUT`, fails, times out, or answers a shape other than
   `{ ok: true, data: { html: string } }`, then the user gets the same message the other TalentHub tools give for
   that case, and the card shows that message and no page. → AC3
6. When a host without MCP Apps calls the tool, then it gets the one-line answer with the link. → AC3
7. When the other four TalentHub tools are called, then their answers and their card are the same as before. → AC3

## Risks to cover

1. A page with `</script>`, `<iframe>`, `window.parent.postMessage`, `top.location` in it: nothing reaches the host,
   the card's own document is untouched.
2. A page string of several hundred KB and one over the size limit: the large one shows, the oversized one is a
   failure, not a crash.
3. An empty `html` string and `html` of the wrong type (number, null, object): a failure, no blank card.
4. Extra fields in `data`: dropped, never forwarded.
5. Vietnamese text and emoji in the page: not garbled.
6. A tool argument that tries to set `caller` or another user's email: refused by the input schema.
7. Two users calling at the same time: each gets the page built for their own email (no shared cache).
8. Card receives a second result, or a result before it has connected: it shows the latest one.
9. The audit line for a call: no HTML, no email of a candidate.

## To clarify

1. Tool name. Recommendation: `talenthub_open_page`, title "Mở trang TalentHub", because it says what the user
   gets and is clearly not one of the four read tools.
2. Cache. Recommendation: no cache for this tool, because the page is large and per user, and a trial should show
   the current data; the other tools keep their cache.
3. Switch. Recommendation: the tool is served only when a setting turns it on (off by default), because the page
   carries candidate data the hub cannot filter; turning it off removes the tool without a redeploy of TalentHub.
4. Size limit. Recommendation: 5 MB (built as 5 MiB, 5,242,880 bytes of UTF-8) of page; above it the answer counts as a failure, because a card host may stall
   on a larger document; the page's real size is not measured yet (TalentHub logs it in `nhat_ky` on each call).
