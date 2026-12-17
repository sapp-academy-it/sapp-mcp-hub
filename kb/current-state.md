# Current state of this repo

Only the current state, overwritten when the repo changes. No history, no how-to: details are in `kb/specs/` and `kb/decisions/`.

## Running

- The hub is a TypeScript pnpm workspace: `apps/hub` (Express, stateless MCP per connector at `/mcp/<id>`, `/healthz`).
- Identity is a shared key header plus a user email header of one allowed domain (`packages/core/src/identity.ts`).
- Every tool call writes one JSON audit line without arguments or results; unexpected errors show a generic message.
- Connectors are listed in `connectors/registry`; `connectors/example` (tool `example_ping`) is the only one.
- The hub ships as one bundled file in a container (`deploy/`); CI checks, builds and smoke-tests the container.
- Design and acceptance: `kb/specs/2026-12-17-hub-scaffold.md`; plan of the hub: `kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md`.

## Missing / switched off

- No TalentHub connector yet, no MCP App cards, no OIDC identity.
- Not deployed to a server yet.
- Process gates of vibemaestro: not installed.
