# Current state of this repo

Only the current state, overwritten when the repo changes. No history, no how-to: details are in `kb/specs/` and `kb/decisions/`.

## Running

- The hub is a TypeScript pnpm workspace: `apps/hub` (Express, stateless MCP per connector at `/mcp/<id>`, `/healthz`).
- Identity: shared key + user email of one allowed domain, as two headers or one `<key>:<email>` header (`packages/core/src/identity.ts`).
- Key without usable email: handshake and fixed tool list only (`kb/specs/2026-12-23-catalog-handshake.md`).
- Every tool call writes one JSON audit line without arguments or results; unexpected errors show a generic message.
- Connectors are listed in `connectors/registry`: `example` (tool `example_ping`) and `talenthub` (four read tools, plus a trial tool).
- MCP App cards: a connector may serve `ui://<id>/<name>.html` pages; `packages/card-kit` builds `connectors/*/cards/*` into one HTML each.
- `talenthub` shows the job card with `talenthub_list_jobs` and `talenthub_overdue_jobs`; the other two tools answer as text.
- A connector may add tools and cards per caller (`extras`); `talenthub` uses it for mini apps, one per TalentHub screen the caller's role allows (`kb/specs/2026-12-18-talenthub-mini-apps.md`).
- Trial, off unless `TALENTHUB_PAGE_TRIAL=true`: `talenthub_open_page` shows the TalentHub page in a card; its buttons run via the card-only `talenthub_page_action` (page-action spec).
- `HUB_CONNECTORS` lists the served connectors explicitly; each reads its settings at start (`configure`), missing ones stop the hub.
- `talenthub` calls TalentHub's `mcp_*` Apps Script functions via `packages/google` (Apps Script API, system account).
- The `mcp_*` functions TalentHub must provide: `connectors/talenthub/CONTRACT.md` (version 1).
- The hub ships as one bundled file in a container (`deploy/`); CI checks, builds and smoke-tests the container.
- On a VM, `deploy/vm.sh` deploys a git version, checks `/healthz`, rolls back and shows status and logs (`kb/specs/2026-12-18-vm-deploy-script.md`).
- Specs: `kb/specs/` (hub scaffold, TalentHub read, jobs card, VM deploy script, mini apps, page card trial, page actions); plan: `kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md`.

## Missing / switched off

- `talenthub` runs against a TalentHub test copy only.
- TalentHub does not provide the mini app functions yet (`mcp_listMiniApps`, `mcp_miniAppPage`, `mcp_miniAppData`): until it does, nobody sees a mini app.
- No OIDC identity; the only way to write in TalentHub is a button of the trial page.
- Page actions need TalentHub's `mcp_action` (not provided yet) and a host that lets a card call an app-only tool (not proven).
- Deployed by hand on one IT VM, reachable on the LAN; no reverse proxy or HTTPS.
- Process gates of vibemaestro: not installed.
