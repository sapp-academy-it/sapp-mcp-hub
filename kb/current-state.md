# Current state of this repo

Only the current state, overwritten when the repo changes. No history, no how-to: details are in `kb/specs/` and `kb/decisions/`.

## Running

- The hub is a TypeScript pnpm workspace: `apps/hub` (Express, stateless MCP per connector at `/mcp/<id>`, `/healthz`).
- Identity is a shared key header plus a user email header of one allowed domain (`packages/core/src/identity.ts`).
- Every tool call writes one JSON audit line without arguments or results; unexpected errors show a generic message.
- Connectors are listed in `connectors/registry`: `example` (tool `example_ping`) and `talenthub` (four read tools).
- `HUB_CONNECTORS` lists the served connectors explicitly; each reads its settings at start (`configure`), missing ones stop the hub.
- `talenthub` calls TalentHub's `mcp_*` Apps Script functions via `packages/google` (Apps Script API, system account).
- The `mcp_*` functions TalentHub must provide: `connectors/talenthub/CONTRACT.md` (version 1).
- The hub ships as one bundled file in a container (`deploy/`); CI checks, builds and smoke-tests the container.
- Specs: `kb/specs/2026-12-17-hub-scaffold.md`, `kb/specs/2026-12-17-talenthub-read.md`; plan: `kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md`.

## Missing / switched off

- TalentHub has no `mcp_*` functions yet, so `talenthub` is tested on fakes only and is not enabled in any deployment.
- No MCP App cards, no OIDC identity, no write tools.
- Not deployed to a server yet.
- Process gates of vibemaestro: not installed.
