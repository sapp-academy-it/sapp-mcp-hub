---
issue: 17
description: "With the right shared key but no usable email, the hub still answers the MCP handshake and tool list, so a LibreChat UI server that sends the caller's identity can be created; every tool call still needs a valid email"
type: task
focus: P1
spec: kb/specs/2026-12-23-catalog-handshake.md
---

# Handshake and tool list without a resolved email

*Recorded in the words of the person who gave the work — 2026-12-23.*

> Tôi đã test đc với email cố định rồi, bây giờ tôi cần bạn hướng dẫn để email lấy từ login mà

> okay làm theo cách 1 đi

Type: task · Focus: P1

## What

An MCP server made in SAPP Copilot (LibreChat) by an admin can carry the header `X-User-Email: {{LIBRECHAT_USER_EMAIL}}`,
which Copilot fills with the signed-in user's email on each chat call. When the server is created or edited, Copilot first
connects once to list its tools; that probe has no user, so the placeholder goes out unreplaced. The hub refuses it (401),
and Copilot refuses to save the server (`MCP_INSPECTION_FAILED`).

The hub keeps requiring the right shared key on every request. When the key is right but the email is missing or not a
valid email of the allowed domain, the hub still answers the MCP handshake and the tool list. Every tool call, and anything
that returns data, still needs a valid email, exactly as today.

## Why

Measured on 2026-12-23 against the live hub: an `initialize` with the shared key and the email header
`{{LIBRECHAT_USER_EMAIL}}` returns 401; with a real email it returns 200. Copilot's probe on create and on update
(`MCPServerInspector`, sapp-copilot) sends the placeholder as is for a server stored in its DB. This is "cách 1" of the
two options given to the person; the other (Copilot skips the probe, and lets such servers set a `timeout`) belongs to
the sapp-copilot repo and is not done here. Without a `timeout`, a Copilot UI server waits 60 s, less than the 120 s a
page action may take: that remains a Copilot task.

## Check

A test where the hub, given the right shared key and the email header `{{LIBRECHAT_USER_EMAIL}}`, answers `initialize`
and `tools/list`, refuses every `tools/call` as unauthenticated, and refuses everything without the right key: red on
main, green after. After deploy, creating the TalentHub server in Copilot with the two headers succeeds.
