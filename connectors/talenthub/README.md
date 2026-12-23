# talenthub connector

Recruiting data from TalentHub, read only. Served at `/mcp/talenthub`.

| Tool | Calls | Returns |
|---|---|---|
| `talenthub_list_jobs` | `mcp_listJobs` | Jobs the user may see, optionally by status or division, each with a link to TalentHub |
| `talenthub_job_overview` | `mcp_jobOverview` | One job and the number of applications per recruiting stage |
| `talenthub_overdue_jobs` | `mcp_overdueJobs` | Open jobs past their due date or due within N days (default 7) |
| `talenthub_pending_approvals` | `mcp_pendingApprovals` | Approval items waiting for the user |
| `talenthub_open_page` (trial, off by default) | `mcp_renderPage` | The TalentHub web app page built for the user, shown in a card |
| `talenthub_page_action` (trial, off by default, pages only) | `mcp_action` | Runs one api function of that page as the user, for a button of the page |

The tools call TalentHub's Apps Script functions through the Apps Script API, as one system account, passing the
signed-in user's email. TalentHub applies its own permissions; the connector holds no business rule. The functions it
expects are described in [CONTRACT.md](CONTRACT.md). The four read tools return no candidate name, email, phone or CV;
the trial page tool is the exception described below.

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

## Mini apps

Each TalentHub screen a person may use is also a mini app: a tool `talenthub_screen_<id>` whose card is the screen's
own page, `ui://talenthub/screen-<id>.html`. TalentHub decides the screens and writes the pages; the connector
(`src/apps.ts`) only:

- lists, per signed-in person, the screens `mcp_listMiniApps` gives them, and nothing for a person with no role;
- serves a screen's page from `mcp_miniAppPage` with its bridge (`cards/app-bridge/`) added first in `<head>`;
- opens a screen with its `load` data, and passes the page's own data calls, through the tool
  `talenthub_mini_app_data` that only pages may call, to `mcp_miniAppData` as the signed-in person;
- refuses a screen that is not in the person's list before asking TalentHub, in plain words;
- keeps the list per person and the page per screen for `TALENTHUB_APPS_CACHE_SECONDS`; while TalentHub fails it uses
  the last good copy, and with none it lists no screen and shows a message page in place of the screen.

The functions and the `window.sappHub` interface a page uses are in [CONTRACT.md](CONTRACT.md#mini-apps).

## Trial: the TalentHub page card

`talenthub_open_page` is served only when `TALENTHUB_PAGE_TRIAL=true`. It calls `mcp_renderPage` for the signed-in
user and shows the page TalentHub returns in the card `ui://talenthub/page.html`. The page holds candidate data the hub
cannot filter, so it travels only under the `_meta` key `sapp/talenthub-page` (`{ html, link }`), which hosts give to
the card and not to the model; the model gets one line with the TalentHub link, and the audit line holds no page. The
answer is never cached. A page over 5 MiB (5,242,880 bytes of UTF-8), empty or not text counts as `UPSTREAM_FAILED`.

The card runs the page in an iframe with `sandbox="allow-scripts"` and `srcdoc`: the page's scripts run, but it has no
same origin with the card, cannot navigate the chat, open popups or submit forms, and the card's MCP Apps connection
takes messages from the card's parent frame only. The page can still post a message straight to the host window
(`window.top`): that is refused only by a host that checks each message's source against the card's frame, as the MCP
Apps host bridge does. The card's source is `cards/page/`.

### Buttons: `google.script.run`

The page's buttons call `google.script.run.<apiFn>(...)`, which exists only inside Google. The hub adds a shim
(`cards/page-shim/`) first in the page's `<head>` that defines it, with `withSuccessHandler`, `withFailureHandler` and
`withUserObject`. A call posts a message to the card. The card acts only on a message from its own frame's window, in
the exact shape, with `fn` matching `^api[A-Za-z0-9_]{1,60}$` and params of at most 4 MiB of UTF-8 as JSON text; it then calls the
tool `talenthub_page_action` through the MCP Apps host and posts the result, or the failure message, back to the
frame. At most 2 calls of a page run at once; the rest wait in the card, in order, so a page loop cannot take the hub's
slots. The tool is not read-only, is never cached, and calls `mcp_action` with the signed-in user's email, never one
from its arguments.

`visibility: app` only hides the tool from the list; a call by name is served to anyone. So `talenthub_open_page` gives
the card, in `_meta` (which the model does not get), a token: an HMAC of the user's email and an expiry (30 minutes),
signed with a random key kept in memory (new at every start, so a restart ends all tokens; reopen the page). The tool
refuses a call whose token is expired, changed, made for another user or from a key the hub no longer has, before
TalentHub is asked: an expired token, or one of an earlier key (a restart), gets the page message "Trang đã hết hạn,
hãy mở lại trang.", the others "no permission". A call with no token field at all is refused by the strict input schema
(audit outcome `REFUSED`). The card queues at most 20 waiting calls and fails the rest at once.
Needs a real host: the card's test for a 413 reads the error text, whose wording the host decides. The
action's result goes to the card in `_meta` too, never in the text. The hub waits for TalentHub up to 120 s, the most it
allows (`TALENTHUB_TIMEOUT_MS` does not apply to it), and the card waits 125 s: an action still running in TalentHub is
not shown as failed, so a user who retries does not write twice. The host's MCP request timeout must be longer than 125 s (LibreChat: `timeout` of the server, 60000 ms by default, set to
130000 in `deploy/librechat.mcp.example.yaml`), or a slow write shows as failed while it completes. A request near the 4 MiB cap needs `HUB_BODY_LIMIT`
above its `1mb` default (the example env file sets `5mb`). Not proven yet, needs a real host: whether LibreChat lets a
card call an app-only tool.

Not proven yet, needs a real host: whether a host's content security policy for cards lets a `srcdoc` frame load
(without `frameDomains` the MCP Apps default is `frame-src 'none'`), and whether the host keeps `_meta` out of the
model's context. The page's Google Fonts link is blocked by that policy; the page falls back to the system font.

## Settings

Needed only when the connector is enabled; the hub refuses to start without them.

| Variable | Default | Meaning |
|---|---|---|
| `TALENTHUB_DEPLOYMENT_ID` | required | Deployment id of the script's API executable deployment |
| `TALENTHUB_WEB_URL` | required | Address of the TalentHub web app |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | required | OAuth client of the Google Cloud project linked to the script |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | required | Refresh token of the system account the script runs as |
| `TALENTHUB_DEV_MODE` | `false` | `true` runs the latest saved code instead of the deployment (script owner only) |
| `TALENTHUB_TIMEOUT_MS` | `30000` | Time limit of one call; page actions always wait 120 s |
| `TALENTHUB_CACHE_SECONDS` | `30` | How long one user's identical read is served from memory; `0` turns it off |
| `TALENTHUB_APPS_CACHE_SECONDS` | `300` | How long a person's mini app list and a mini app's page are kept, 10–3600; while TalentHub fails, the last good copy is used |
| `TALENTHUB_PAGE_TRIAL` | `false` | `true` serves the trial page tool, its action tool and its card |

## Errors

TalentHub's codes `NO_PERMISSION`, `NOT_FOUND` and `INVALID_INPUT` reach the user with the hub's message for them. The
one exception is `mcp_action`'s `ACTION_FAILED`: its message (up to 300 characters) goes to the page's failure handler,
never to the audit log. A
token or API failure, a script exception, a call over the time limit, or an answer that does not match the contract is
shown as `UPSTREAM_FAILED`; nothing TalentHub or Google wrote reaches the user or the audit log.
