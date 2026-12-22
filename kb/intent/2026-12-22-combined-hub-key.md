---
issue: 13
description: "Accept one combined header (shared key + ':' + email) so an MCP server created in the LibreChat UI can call the hub"
type: task
focus: P1
spec: kb/specs/2026-12-22-combined-hub-key.md
---

# Combined hub key header for MCP servers created in the LibreChat UI

*Recorded in the words of the person who gave the work — 2026-12-22.*

> okay, luồng add vào file yalm thì tạm oke, còn 1 luồng muốn test mcp trực tiếp từ UI, thì tôi sẽ phải tạo 1 mcp trên đó, và sẽ cần check header + value, value này tôi muốn có cấu trúc là HUB_SHARED_KEY + ":" + email, bạn hãy viết code đi

Type: task · Focus: P1

## What

Today the hub knows the caller from two headers that librechat.yaml fills in: the shared key and the user's email.
An MCP server created by hand in the LibreChat UI takes only one header name and one fixed value. The hub also
accepts a single header whose value is the shared key, then `:`, then the email. It checks that value the same way
(the key, then the email's shape and domain). The two-header flow keeps working unchanged.

## Why

The person wants to test the hub's connectors straight from the LibreChat UI, without editing librechat.yaml and
restarting LibreChat for each test.

## Check

`pnpm test` in `packages/core` covers the combined value: accepted with a good key and email, refused with a wrong key,
a missing `:`, a bad email or a foreign domain. The two-header tests stay green.
