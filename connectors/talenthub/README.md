# talenthub connector

Recruiting data from TalentHub, read only. Served at `/mcp/talenthub`.

| Tool | Calls | Returns |
|---|---|---|
| `talenthub_list_jobs` | `mcp_listJobs` | Jobs the user may see, optionally by status or division, each with a link to TalentHub |
| `talenthub_job_overview` | `mcp_jobOverview` | One job and the number of applications per recruiting stage |
| `talenthub_overdue_jobs` | `mcp_overdueJobs` | Open jobs past their due date or due within N days (default 7) |
| `talenthub_pending_approvals` | `mcp_pendingApprovals` | Approval items waiting for the user |

The tools call TalentHub's Apps Script functions through the Apps Script API, as one system account, passing the
signed-in user's email. TalentHub applies its own permissions; the connector holds no business rule. The functions it
expects are described in [CONTRACT.md](CONTRACT.md). No candidate name, email, phone or CV is returned.

## Card

`talenthub_list_jobs` and `talenthub_overdue_jobs` point to the MCP App card `ui://talenthub/jobs.html`. A client
that supports MCP Apps shows it with the result: one row per job, past-due jobs marked, and a "Mở trong TalentHub"
button that asks the host to open TalentHub (http or https only). If the host will not open it, the card shows the
address as text.

Beside the data, both tools put `{ mode, link }` under the `_meta` key `sapp/talenthub-card` of the result: which list
it is (jobs, or overdue with its window in days) and the TalentHub address, so the card is right on hosts that do not
say which tool ran, and keeps its button for an empty list. The text answer does not change. The card only displays
the tool result; it calls nothing itself.

The card's source is `cards/jobs/`: `card.html`, `main.ts` (entry), `card.ts` (wiring to the host), `render.ts`
(drawing) and `meta.ts` (the `_meta` shape, shared with the tools). `pnpm cards` builds it; the hub build and the test
setup build it too.

## Settings

Needed only when the connector is enabled; the hub refuses to start without them.

| Variable | Default | Meaning |
|---|---|---|
| `TALENTHUB_DEPLOYMENT_ID` | required | Deployment id of the script's API executable deployment |
| `TALENTHUB_WEB_URL` | required | Address of the TalentHub web app |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | required | OAuth client of the Google Cloud project linked to the script |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | required | Refresh token of the system account the script runs as |
| `TALENTHUB_DEV_MODE` | `false` | `true` runs the latest saved code instead of the deployment (script owner only) |
| `TALENTHUB_TIMEOUT_MS` | `30000` | Time limit of one call |
| `TALENTHUB_CACHE_SECONDS` | `30` | How long one user's identical read is served from memory; `0` turns it off |

## Errors

TalentHub's codes `NO_PERMISSION`, `NOT_FOUND` and `INVALID_INPUT` reach the user with the hub's message for them. A
token or API failure, a script exception, a call over the time limit, or an answer that does not match the contract is
shown as `UPSTREAM_FAILED`; nothing TalentHub or Google wrote reaches the user or the audit log.
