# Current state of this repo

Only the current state, overwritten when the repo changes. No history, no how-to: details are in `kb/specs/` and `kb/decisions/`.

## Running

- The hub is a TypeScript pnpm workspace: `apps/hub` (Express, stateless MCP per connector at `/mcp/<id>`, `/healthz`).
- Identity: shared key + user email of one allowed domain, as two headers or one `<key>:<email>` header (`packages/core/src/identity.ts`).
- Key without usable email: handshake and fixed tool list only (`kb/specs/2026-12-23-catalog-handshake.md`).
- Every tool call writes one JSON audit line without arguments or results; unexpected errors show a generic message.
- Connectors are listed in `connectors/registry`: `example` (tool `example_ping`) and `talenthub` (two read tools, the page, its buttons and their status).
- MCP App cards: a connector may serve `ui://<id>/<name>.html` pages; `packages/card-kit` builds `connectors/*/cards/*` into one HTML each.
- A connector may add tools and cards per caller (`extras`); no connector uses it now.
- Off unless `TALENTHUB_PAGE_TRIAL=true`: `talenthub_open_page` shows the TalentHub page in a card; buttons via card-only `talenthub_page_action`.
- One press of a button runs at most once; with no answer the card asks `talenthub_page_action_status` (`kb/specs/2026-12-30-talenthub-one-press.md`); a press TalentHub does not know counts as not known (`kb/specs/2026-12-30-talenthub-unknown-press.md`), and an error with no text as a lost answer (`kb/specs/2026-12-30-talenthub-empty-error.md`). Needs TalentHub's `mcp_actionStatus`.
- Web links clicked in that page open through the host (`kb/specs/2026-12-25-talenthub-match-source.md`).
- `talenthub_jobs`, `talenthub_report`: named fields via `mcp_action`, no candidate data (`kb/specs/2026-12-24-talenthub-read-tools.md`).
- `HUB_CONNECTORS` lists the served connectors explicitly; each reads its settings at start (`configure`), missing ones stop the hub.
- `talenthub` calls TalentHub's `mcp_renderPage` and `mcp_action` via `packages/google` (Apps Script API, system account).
- Those functions and `mcp_actionStatus`, in TalentHub's `THU` and `THAT` modes: `connectors/talenthub/CONTRACT.md`.
- The hub ships as one bundled file in a container (`deploy/`); CI checks, builds and smoke-tests the container.
- On a VM, `deploy/vm.sh` deploys a git version, checks `/healthz`, rolls back and shows status and logs (`kb/specs/2026-12-18-vm-deploy-script.md`).
- Specs: `kb/specs/`, one per change; the TalentHub read and jobs card specs describe tools removed by the page-only spec; plan: `kb/plans/2026-12-17-mcp-hub-khung-va-talenthub.md`.

## Missing / switched off

- No tool gives the model candidate data as text; it gets the job list and report figures only.
- No OIDC identity; the only way to write in TalentHub is a button of its page.
- In the card, TalentHub buttons that ask with the browser's `confirm()` do nothing; TalentHub must ask inside the page.
- Page actions need a host that lets a card call an app-only tool (not proven).
- Deployed by hand on one IT VM, reachable on the LAN; no reverse proxy or HTTPS.
- Process gates of vibemaestro: not installed.
