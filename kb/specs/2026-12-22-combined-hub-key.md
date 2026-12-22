---
description: "The hub also accepts the shared key and the user's email in one header value, key:email, for MCP servers created in the LibreChat UI"
---

# Combined hub key header

Intent: kb/intent/2026-12-22-combined-hub-key.md

## Goal

1. An MCP server created by hand in the LibreChat UI, with one header `X-Hub-Key: <shared key>:<email>`, reaches
   the hub's connectors as that email. → AC1
2. A wrong key, a malformed value or an email outside the allowed domain is refused exactly as today. → AC2
3. The two-header flow from librechat.yaml (`X-Hub-Key` + `X-User-Email`) works unchanged. → AC3

## Constraints

- Security is the same as today: the key is still compared in constant time, the email still has to match the
  email shape and the allowed domain (`HUB_ALLOWED_EMAIL_DOMAIN`), and the identity still never comes from tool arguments.
- No new secret and no new setting: the combined value uses the same `HUB_SHARED_KEY`.
- Backward compatible: nothing changes in the hub's config, in librechat.yaml or in clients that send two headers.
- The shared key and the email never appear in logs or error messages.

## Acceptance criteria

1. When a request carries only `X-Hub-Key: <shared key>:<email>` with a good key and an email of the allowed
   domain, then the hub serves it as that email (lower-cased, trimmed). → AC1
2. When the shared key itself contains `:`, then the combined value still works: the value is split at its last
   `:`, since an email never contains one. → AC1
3. When the key part is wrong, the value has no `:`, the email part is empty, not an email, or of another domain,
   then the request is refused as unauthenticated, like a wrong key today. → AC2
4. When a request carries `X-User-Email` as well, then the two-header flow applies: `X-Hub-Key` is the plain key and
   the email comes from `X-User-Email`. → AC3
5. When the README and the LibreChat example are read, then they show how to set the combined header for an MCP
   server created in the UI. → AC1

## Risks to cover

1. A key that contains `:` (and `#`), in both flows.
2. A combined value with the right key but no email part (`<key>:`), or only `:`.
3. An email part with spaces or upper case around it; an email part with a second `@` or another domain.
4. A combined value whose key part is a prefix of the real key, or the real key with extra characters.
5. A combined value sent together with `X-User-Email`: the combined value must not be accepted as a key then.
6. An empty header and a header sent twice (an array value), refused.

## To clarify

1. Exposure of the shared key in the UI. Whoever creates the MCP server in the LibreChat UI types the shared key,
   and the key is stored in LibreChat's database; anyone who knows it can claim any email of the domain, as today
   with the two-header flow. A UI server shared with other users also calls as the one fixed email in its header.
   Recommendation: keep it as asked (same key, for testing), and say this in the README; if the UI flow outlives
   testing, a separate optional test key that can be turned off would be the next step.
2. Header name. Recommendation: reuse `X-Hub-Key` (a value with an email after the last `:` and no `X-User-Email`
   header), so a UI server needs only one header and no new name to learn.
