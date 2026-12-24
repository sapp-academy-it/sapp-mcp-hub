---
description: "With the right shared key but no usable email, the hub answers initialize, ping, notifications and tools/list from the connector's fixed tools only; every other request still needs a valid email"
---

# Handshake and tool list without a resolved email

Intent: kb/intent/2026-12-23-catalog-handshake.md

## Goal

1. An admin can create, and later edit, a TalentHub server in SAPP Copilot with `X-Hub-Key: <key>` and
   `X-User-Email: {{LIBRECHAT_USER_EMAIL}}`: Copilot's probe, which has no user, gets the handshake and the tool list. → AC1
2. Nothing that runs a tool, reads a page or returns data is served without a valid email, as today. → AC2
3. Without the right shared key, nothing is served, as today. → AC3

## Constraints

- Security: the shared key stays required on every request, in both header forms (two headers, or the combined
  `<key>:<email>`), checked as today.
- Security: a request without a valid email never reaches a connector's outside system: no tool handler runs, no
  connector extras are loaded (TalentHub's per-user screens come from TalentHub for one email), no page is read.
- Security: a batch (an array of messages) is served without an email only when every message in it is allowed so.
- Compatibility: requests with a valid email behave exactly as today. No new setting, no new secret.
- Privacy: the key and the header values never appear in logs or error bodies.

## Acceptance criteria

Terms. *Valid email* = what the hub accepts today: an email of the allowed domain. *Keyed caller* = a request with
the right shared key whose email is missing, empty, or not a valid email (for example the literal
`{{LIBRECHAT_USER_EMAIL}}`).

1. When a keyed caller sends `initialize`, `ping`, a notification (`notifications/...`) or `tools/list`, then the hub
   answers as for any caller; `tools/list` lists the connector's own fixed tools and none of the per-user ones
   (TalentHub's `talenthub_screen_*` and `talenthub_mini_app_data`). → AC1
2. When a keyed caller sends any other method (`tools/call`, `resources/list`, `resources/read`,
   `resources/templates/list`, `prompts/...`, an unknown method), alone or inside a batch with allowed messages, then
   the whole request gets 401 `UNAUTHENTICATED`, the same body as today, and no connector code runs. A request
   refused before its method is read (an unknown connector 404, a body that is not a JSON object or array 400, an
   oversized body 413) gets that answer, as a caller with an email does. → AC2
3. When a request has a wrong, missing or empty shared key, then it gets 401 whatever its method and email, as
   today. → AC3
4. When a request has the right key and a valid email, then every method behaves as today (per-user tools listed,
   calls served and audited). → AC2
5. When the README and `deploy/librechat.mcp.example.yaml` are read, then they say that a Copilot UI server sends
   the caller's identity only through headers set by an admin (via the API), why the hub answers the probe, and that
   such a server waits 60 s at most. → AC1

## Risks to cover

1. The literal `{{LIBRECHAT_USER_EMAIL}}` in `X-User-Email`, and in the combined form `<key>:{{LIBRECHAT_USER_EMAIL}}`.
2. No email header at all with a plain right key (today: refused; after: handshake only).
3. A batch mixing `tools/list` with `tools/call`, and a batch of only allowed methods.
4. A body that is not JSON-RPC (no `method`, a number, `null`, an empty array): refused, not served as handshake.
5. A method name that only starts like an allowed one (`tools/listx`, `notifications` without a slash, `initialize `).
6. `tools/list` by a keyed caller on TalentHub: the extras function is never called (no outside call).
7. The right key with an email of another domain or a second `@`: keyed caller, handshake only.
8. A wrong key with a valid email and an allowed method: 401.

## To clarify

1. Per-user tools in Copilot's catalog. Copilot builds its catalog from the probe, so with this change the catalog
   shows TalentHub's fixed tools (including `talenthub_open_page`) and not the screens of one fixed email, as the
   fixed-email server did. Recommendation: accept; the page tool covers the screens, and it is more correct than
   listing one person's screens for everyone. Whether Copilot also re-lists tools per user at chat time is to be seen
   after deploy.
2. The 60 s wait of a Copilot UI server (it cannot set `timeout`), shorter than the 120 s a page action may take.
   Recommendation: out of scope here; it is a sapp-copilot task, together with skipping the probe for servers whose
   headers carry the caller's identity.
