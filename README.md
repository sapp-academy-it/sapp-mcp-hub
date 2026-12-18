# sapp-mcp-hub

MCP hub between SAPP Copilot (LibreChat) and the apps of SAPP's departments.

Each department app is exposed as a connector at its own path, `/mcp/<connector>`, with MCP tools. The hub handles user
identity, the MCP protocol, audit logging and load limits. Business rules and permissions stay in each department's app.

## Layout

| Path | What it holds |
|---|---|
| `apps/hub` | The HTTP process: one stateless MCP endpoint per connector, `/healthz` |
| `packages/core` | Shared by every connector: identity, error codes, audit log, limits, the connector contract |
| `packages/google` | Client of the Google Apps Script API: OAuth token refresh, `scripts.run`, time limit |
| `connectors/example` | A working connector with one tool, `example_ping`; the template for new connectors |
| `connectors/talenthub` | Recruiting data from TalentHub, read only ([README](connectors/talenthub/README.md)) |
| `connectors/registry` | The list of connectors the hub can serve |
| `deploy` | Dockerfile, compose file, `.env.example`, an example LibreChat entry |
| `docs` | [Adding a connector](docs/adding-a-connector.md) |

## How a request is handled

1. The client (LibreChat) posts an MCP message to `/mcp/<connector>` with two headers: `X-Hub-Key`, a secret shared with
   the hub, and `X-User-Email`, the signed-in user's email.
2. The hub refuses the request with 401 unless the key matches and the email belongs to the allowed domain, and with 404
   unless the connector is enabled.
3. The tool runs with the caller's identity. Calls over the concurrency cap are refused as overloaded.
4. Each call writes one JSON audit line to stdout: time, user, connector, tool, outcome and duration. Tool arguments and
   results are never logged; an unexpected error reaches the client as a generic message.

## Running

Requires Node.js 22 or later and pnpm.

```bash
pnpm install
cp deploy/.env.example deploy/.env       # set HUB_SHARED_KEY (16+ characters)
HUB_SHARED_KEY=... HUB_CONNECTORS=example pnpm dev   # http://localhost:8080
docker compose -f deploy/compose.yaml up --build
```

| Variable | Default | Meaning |
|---|---|---|
| `HUB_SHARED_KEY` | required | Secret the client sends in `X-Hub-Key`, at least 16 characters |
| `HUB_ALLOWED_EMAIL_DOMAIN` | `sapp.edu.vn` | Only emails of this exact domain are accepted |
| `HUB_CONNECTORS` | required | Comma-separated ids to serve, like `example,talenthub`; an unknown id, or a listed connector without its settings, stops the hub at start |
| `HUB_MAX_CONCURRENT` | `20` | Tool calls running at once before new ones are refused |
| `HUB_BODY_LIMIT` | `1mb` | Largest request body |
| `PORT` | `8080` | Listening port |

`deploy/librechat.mcp.example.yaml` shows the LibreChat entry for one connector.

## Deploying on a VM

On a VM with git, Docker (compose plugin) and curl, a clone of this repo and a filled `deploy/.env` (`chmod 600`), run
from the clone, as the account that owns it:

```bash
deploy/vm.sh deploy            # build and start the latest main, then wait for /healthz
deploy/vm.sh deploy v1.2       # a tag, branch or commit instead
deploy/vm.sh rollback          # back to the last version that passed the health check
deploy/vm.sh status            # version, container, health
deploy/vm.sh logs 200          # the last 200 lines of the hub log
```

Before changing anything, `deploy` checks the tools and access to Docker, `deploy/.env` (present, not readable by
others, the hub's and each listed connector's settings set, read the way compose reads it) and that the clone has no
local edits; it names what is missing, never a value. A failed checkout or build leaves the running container as it
is. A hub that does not become healthy, or serves other connectors than `HUB_CONNECTORS` lists, makes it print the
log and stop; going back is `deploy/vm.sh rollback`, to the last version that passed the check, even after a failed
deploy was retried.

## Checks

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

CI runs the same checks, then builds the container and calls it.
