---
description: "Buttons on the TalentHub page card work: google.script.run goes through the card and the app-only tool talenthub_page_action to TalentHub mcp_action"
---

# TalentHub page actions (trial)

Intent: kb/intent/2026-12-23-talenthub-page-action.md

## Goal

1. A user who opens the TalentHub page in the chat (`talenthub_open_page`) can press the page's buttons, and each
   button's `google.script.run.<apiFn>(...)` runs that api function as the user in TalentHub, with its result or its
   error reaching the page's own success or failure handler. → AC1
2. Only the page, through its card, can ask for an action; the assistant cannot see or call the tool, and the page
   can act only as the signed-in user. → AC2
3. Nothing else changes: the website, the four read tools, the mini-app tools and the identity handling stay as they
   are, and with the trial off none of this is served. → AC3

## Constraints

- Shared contract with the TalentHub repo, not to be changed here: function `mcp_action`; request
  `{ version: 1, caller, args: { fn, params } }` with `fn` matching `/^api[A-Za-z0-9_]{1,60}$/` and `params` an array of
  JSON values; answer `{ ok: true, data: { result } }`, or `{ ok: false, error: { code } }` with code `NO_PERMISSION`,
  `NOT_FOUND` or `INVALID_INPUT`, or `ACTION_FAILED` with a `message` of at most 300 characters (the text the api
  function threw, meant for the page's failure handler).
- The caller is the email of the hub's authenticated identity, never a tool argument.
- The tool is hidden from the assistant's list, but the hub serves a call by name to anyone: only a call with a token
  minted for the same user by `talenthub_open_page` (HMAC of email and expiry, 30 minutes, in-memory key) is run.
- `params` is at most 4 MiB (4,194,304 bytes) of UTF-8 as JSON text; a larger one is refused before TalentHub is called.
- The hub logs no upstream error detail, params or result; the audit line stays outcome code only. The `ACTION_FAILED`
  message goes to the page and nowhere else.
- The page frame keeps `sandbox="allow-scripts"` only. The card acts only on a message from that frame's own window
  with the expected shape; everything else the frame sends is ignored.
- The tool is not read-only and its answers are not cached.
- Owner-approved change (2026-12-23), the person's words: "ok duyệt cả 2, kèm sửa đổi đó, code đi" ("ok, I approve
  both, with that change, go ahead and code"). The change: `talenthub_page_action` waits for TalentHub up to 120 s, the
  hub's maximum, instead of `TALENTHUB_TIMEOUT_MS` (default 30 s), because an action that runs past the timeout keeps
  writing on the TalentHub side, so a user who retries could write the same data twice. The other tools keep their
  timeout unchanged.
- Served only with `TALENTHUB_PAGE_TRIAL=true`, together with `talenthub_open_page`; the trial wording keeps "Bản thử"
  and drops "chỉ xem".
- Scope: `connectors/talenthub`, `apps/hub`, docs and `kb`; no change to identity, the four data tools, the mini-app
  tools or CI files.

## Acceptance criteria

1. When the page calls `google.script.run.apiSomething(a, b)` with success and failure handlers set, then the card
   asks the hub for that action, and the success handler gets the `result` TalentHub returned, or the failure handler
   gets an error whose `message` is the one TalentHub returned (`ACTION_FAILED`) or the hub's usual message for the
   other codes. → AC1
2. When the page chains `withSuccessHandler`, `withFailureHandler` and `withUserObject` in any order, then each call
   keeps its own handlers and the user object is passed as the handler's second argument, as in Apps Script; a call
   with no failure handler fails quietly. → AC1
3. When the trial is on, then `talenthub_page_action` is listed for a card (visibility `app` only) and is absent from
   the assistant's tool list; when the trial is off, it is not served at all. → AC2
   Review found that hiding a tool only changes the list, not who may call it by name, so a model (or text injected
   through CV or job data) could write as the user. Added: `talenthub_open_page` gives the card, in `_meta`, a token
   (HMAC of the user's email and an expiry 30 minutes ahead, signed with 32 random bytes kept in memory and new at every
   start); the tool refuses an expired, changed, other-user or unknown-key token before calling TalentHub (an expired or
   unknown-key one with the page message "Trang đã hết hạn, hãy mở lại trang.", the others as no permission). A call
   with no token field at all is refused by the strict input schema (audit outcome `REFUSED`, not `NO_PERMISSION`).
4. When the tool is called, then TalentHub's `mcp_action` is asked with `caller` equal to the signed-in email, and an
   argument that tries to set `caller` or any other extra field is refused before TalentHub is called. → AC2
5. When `fn` does not match the pattern, or `params` is not an array, or its JSON text is over 4 MiB in UTF-8 bytes, then the call is
   refused with the invalid-input message and TalentHub is not called. → AC2
6. When the card gets a message from the page, then it acts only if the message came from the frame's own window, has
   the expected shape, its `fn` matches the pattern and its size is within the cap; otherwise it does nothing and
   posts nothing. → AC2
7. When the page loads, then the shim exists before the page's own scripts run (inserted at the start of `<head>`
   after a leading `<meta charset>`), and the frame's sandbox is still `allow-scripts` only. → AC1, AC3
8. When TalentHub answers a shape other than the contract's, or fails or times out, then the page's failure handler
   gets the hub's usual unavailable message and no detail from upstream. → AC1
9. When a page action is called, then the hub waits for TalentHub up to 120 s even when `TALENTHUB_TIMEOUT_MS` is
   lower, and every other TalentHub tool keeps `TALENTHUB_TIMEOUT_MS`. → AC1, AC3
10. When a page fires many actions at once, then the card runs at most 2 at a time and the rest in order, and waits
    for the hub 125 s, longer than the hub waits for TalentHub, so a slow write is not shown as failed. → AC1
11. When a call to the tool has no token field, an empty or changed token, an expired one, one of an earlier key or
    another user's, then it is refused and TalentHub is not called; an expired or earlier-key token says the page
    expired and must be reopened. → AC2
12. When more than 20 calls wait in the card, or the host call throws at once, then the extra call fails with the
    generic message and the slot is freed. → AC1
13. When the other TalentHub tools and the mini apps are used, then their answers are as before; `talenthub_open_page`
   still sends the page only in `_meta`, and its wording says the page can act and stays marked as a trial. → AC3

## Risks to cover

1. `fn` such as `__proto__`, `constructor`, `then`, a name with a dot, space or over 64 characters, an empty one: the
   shim does not treat `then` as an api call (so the proxy is not mistaken for a promise) and the pattern refuses the
   rest on both card and tool.
2. A message to the card from the parent, from another frame, or from the frame with the right shape but the wrong
   field types (`fn` a number, `params` an object, an id that is not a string): ignored.
3. Params of exactly 4 MiB and one byte over; non-ASCII params counted in UTF-8 bytes, not characters.
4. A page that never sets a handler, calls twice at once, or whose reply arrives after the card was redrawn with
   another result: each reply goes to its own call only, and a stale reply is dropped.
5. An `ACTION_FAILED` message over 300 characters or not a string, or `ok: true` with no `result`: treated as an
   upstream failure, not forwarded.
6. The `ACTION_FAILED` text and the params never reach the audit line, the logs or the assistant's context.
7. A page string with the shim's marker text, no `<head>`, or only a doctype: the shim is still inserted once, first.
8. TalentHub's `ACTION_FAILED` on the four existing functions: still an upstream failure (the new code is accepted for
   `mcp_action` only).
9. Whether LibreChat's MCP Apps host lets a card call an app-only tool is not known; the mini-app data tool assumes it
   can. If it cannot, every action fails at the card, and the card shows the failure handler's message, not a blank.
10. Also needing a real host: LibreChat's per-server request timeout (`timeout`, 60 s by default) must be above 125 s,
    and the card's reading of a 413 (by its error text) depends on the wording the host gives.

## To clarify

none
