---
description: "Hub server with one MCP endpoint per connector, shared core, example connector, Docker and CI"
---

# Hub scaffold and connector template

Intent: kb/intent/2026-12-17-hub-scaffold.md

## Goal

1. An MCP client (MCP Inspector, LibreChat) connects to the hub at `/mcp/<connector>` and calls a connector's tools. → AC1
2. Only callers that present the shared key and a user email of the allowed domain get in; everyone else is refused with a clear error. → AC2
3. Every tool call leaves one audit line saying who, which connector, which tool, result and duration, with no tool arguments or results in it. → AC3
4. A developer adds a connector for a new department by following one guide, without touching the hub process or the shared packages. → AC4
5. The hub runs from one container with one command, and CI proves typecheck, lint, tests and build on every push. → AC5

## Constraints

- No secret in the repo: the shared key and any token come from environment variables; the repo holds only `.env.example` with names.
- Audit and error output never carry tool arguments, tool results or anything a connector returns (they may hold personal data).
- The shared key is compared in constant time; a refused request reveals nothing about which part was wrong beyond "unauthenticated".
- Stateless MCP over streamable HTTP, so more than one hub instance can run behind a proxy.
- Runs on Node.js 22 or later on Linux (container) and on Windows for development.

## Acceptance criteria

1. When a client sends an MCP `initialize`, `tools/list` and `tools/call ping` to `/mcp/example` with a valid key and email, then it gets the example connector's tools and `ping` answers with the caller's email and the connector id. → AC1
2. When the path names a connector that is not registered or not enabled, then the hub answers 404 with a JSON error and runs no connector code. → AC1
3. When `/healthz` is called, then it answers 200 with the list of enabled connector ids, without needing a key. → AC5
4. When the shared key is missing, wrong, or of a different length, then the hub answers 401 and no tool runs. → AC2
5. When the email header is missing, malformed, or of a domain other than the allowed one, then the hub answers 401 and no tool runs. → AC2
6. When a tool runs, succeeds or fails, then exactly one JSON audit line is written with time, user email, connector, tool, outcome and duration, and no arguments or results. → AC3
7. When a tool throws a hub error (no permission, not found, invalid input, upstream failure, overloaded), then the MCP result is an error with that code and a short message for the user, and an unexpected error shows a generic message without its stack. → AC3
8. When a developer copies the example connector, gives it a new id and registers it in the connector registry, then the hub serves it at `/mcp/<new id>` with no change in the hub app or the shared packages. → AC4
9. When `HUB_CONNECTORS` lists some connector ids, then only those are mounted; an id in the list that does not exist stops the hub at start with a clear message. → AC4
10. When `docker compose up` runs with an `.env` made from `.env.example`, then the hub starts and criterion 1 holds against the container. → AC5
11. When code is pushed, then CI runs install, typecheck, lint, test and build, and fails if any of them fails. → AC5

## Risks to cover

1. Shared key of a different length than the expected one, or empty while the server key is empty too (server must refuse to start without a key).
2. Email header with uppercase letters, surrounding spaces, two addresses, or a look-alike domain (`x@sapp.edu.vn.evil.com`, `x@evil-sapp.edu.vn`).
3. A connector id in the path with odd characters (`..`, encoded slashes, unicode) or of a disabled connector.
4. A tool that throws a plain `Error` with personal data in its message: the client and the audit line must not show it.
5. Two connectors registered with the same id: the hub must refuse to start.
6. A body that is not JSON or is very large: refused before any connector code runs.
7. GET and DELETE on `/mcp/<id>` (session methods unused in stateless mode): answered 405, not a crash.
8. Many concurrent calls beyond the limit: extra calls get the overloaded error, not a hang.

## To clarify

- The example connector is named `example` (served at `/mcp/example`) rather than `_template` as the plan wrote, because an underscore id looks private in URLs and LibreChat config. Recommendation: `example`, and the plan's P6 row reads it so.
- The user email header name is `X-User-Email` and the key header `X-Hub-Key`, set in LibreChat with `{{LIBRECHAT_USER_EMAIL}}`; whether the fork fills that placeholder is still open point 2 of the plan. Recommendation: build on headers now, since `packages/core` keeps identity behind one interface that OIDC can replace.
- The allowed email domain defaults to `sapp.edu.vn` and is configurable. Recommendation: keep it configurable for test environments.
