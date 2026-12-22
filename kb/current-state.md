# Current state of this repo

Only the current state, overwritten when the repo changes. No history, no how-to: details are in `kb/specs/` and `kb/decisions/`.

## Running

- The hub is a TypeScript pnpm workspace: `apps/hub` (Express, stateless MCP per connector at `/mcp/<id>`, `/healthz`).
- Identity is a shared key header plus a user email header of one allowed domain (`packages/core/src/identity.ts`).
- Every tool call writes one JSON audit line without arguments or results; unexpected errors show a generic message.
- Connectors are listed in `connectors/registry`: `example` (tool `example_ping`) and `talenthub` (four read tools, plus a trial tool).
- MCP App cards: a connector may serve `ui://<id>/<name>.html` pages; `packages/card-kit` builds `connectors/*/cards/*` into one HTML each.
- `talenthub` shows the job card with `talenthub_list_jobs` and `talenthub_overdue_jobs`; the other two tools answer as text.
- Trial, off unless `TALENTHUB_PAGE_TRIAL=true`: `talenthub_open_page` shows the TalentHub page in a sandboxed card only.
- `HUB_CONNECTORS` lists the served connectors explicitly; each reads its settings at start (`configure`), missing ones stop the hub.
- `talenthub` calls TalentHub's `mcp_*` Apps Script functions via `packages/google` (Apps Script API, system account).
- The `mcp_*` functions TalentHub must provide: `connectors/talenthub/CONTRACT.md` (version 1).
- The hub ships as one bundled file in a container (`deploy/`); CI checks, builds and smoke-tests the container.
- On a VM, `deploy/vm.sh` deploys a git version, checks `/healthz`, rolls back and shows status and logs (`kb/specs/2026-12-18-vm-deploy-script.md`).
- Specs: `kb/specs/` (hub scaffold, TalentHub read, jobs card, page card trial); plan: `kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md`.

## Missing / switched off

- `talenthub` has run against a TalentHub test copy only; it is not enabled in any deployment.
- No OIDC identity, no write tools.
- Not deployed to a server yet.
- Process gates of vibemaestro: not installed.
