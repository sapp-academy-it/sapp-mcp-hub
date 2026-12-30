# talenthub connector

TalentHub for the signed-in user: job list and recruiting report for the assistant, and the TalentHub page with its
buttons in a card. Served at `/mcp/talenthub`.

| Tool | Calls | Does |
|---|---|---|
| `talenthub_jobs` | `mcp_action` → `apiDanhSachJob` | Jobs the user may see: id, title, division, level, headcount, status, dates, days left, SLA, TA names; filter by status (as stored: Mở, Nháp, Tạm dừng, Đóng, Hủy; the screen labels Đang tuyển and Bản nháp are understood), division or due within N days (jobs in status Mở only) |
| `talenthub_report` | `mcp_action` → `apiBaoCao` | The recruiting report of a period (month, quarter, year, to date, or from/to): headline figures, time to fill by job (`filled`: somebody was hired)/source/level, SLA by step with how many cases are late now, overdue by division, funnel, hires per TA (names) |
| `talenthub_open_page` | `mcp_renderPage` | Shows the TalentHub web app page built for the user in a card |
| `talenthub_page_action` (pages only) | `mcp_action` | Runs one api function of that page as the user, for a button of the page |
| `talenthub_page_action_status` (pages only) | `mcp_actionStatus` | Tells the card what became of a press it got no answer for; runs nothing |

All five are served only when `TALENTHUB_PAGE_TRIAL=true` (the name is historical: it works with the test and the official TalentHub; the page's
buttons write to the data TalentHub is using, and on the official one mail reaches the candidates); otherwise the connector serves no tool, a client's `tools/list`
on it fails ("Method not found"), and it is best left out of `HUB_CONNECTORS`. They call TalentHub's
Apps Script functions through the Apps Script API, as one system account, passing the signed-in user's email.
TalentHub applies its own permissions; the connector holds no business rule. The functions are described in
[CONTRACT.md](CONTRACT.md).

The two read tools run one api function the hub fixes; the model never names a function. Their answer is rebuilt
from named fields only: no candidate data, no email of anyone (a TA shows by name, an entry that is an email is
left out), at most 200 rows per list with the count of the rest. They wait up to 120 s, like a page action. An
`ACTION_FAILED` (TalentHub's api function threw: no right to that part, or a failure) reaches the model as the hub's
own text naming both causes, never TalentHub's message. Each `talenthub_jobs` call makes TalentHub reload its job list
(its shared job cache is cleared) and write one `XEM` line to its log, as the web app's refresh does. The page goes to the card only.

## The page card

`talenthub_open_page` calls `mcp_renderPage` for the signed-in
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

The browser's own `confirm()`, `alert()` and `prompt()` do not work in the frame (`confirm()` answers no at once): a
button of the page must ask inside the page.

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

### One press, one write

A wait can end while TalentHub is still writing: the host's (it may be shorter than the hub's 120 s), the hub's or the
network's. So the card gives each press an id, and TalentHub runs an id at most once. When no sure answer comes, the
card does not report a failure: it shows "đang hỏi lại TalentHub…" above the page and asks
`talenthub_page_action_status` with the same id, for about 7.5 minutes at most. It never runs the action again itself.

| TalentHub says | The page is told | The same press again |
|---|---|---|
| `DONE` | it ran; reopen the page to see it | asks again, does not run |
| `UNKNOWN`, `NOT_RUN`, or no answer to 3 questions in a row | the result is not known; reopen the page and check | asks again, does not run |
| `FAILED` | TalentHub reported an error; check first | runs, with a new id |

`NOT_RUN` means TalentHub remembers no such press. Its memory can drop an id early, so the press may have run: the page
is not told that it did not.

"The same press" is the same function with the same params in the page now shown. Opening the page again starts afresh.
The page itself stays busy until it is told. An error result with no text (a call that failed on the way, such as a
gateway's 503) is a lost answer too. One with a text also costs one question, since a host may word its own
timeout as one. If that question gets no answer, or it is `NOT_RUN`, the error is shown as it came and the press is not held back.

### Links

The frame may open no tab, so the shim hands a click on an `http` or `https` link to the card, which asks the host to
open it (`openLink`); if the host refuses, the card shows the address as text. The card takes the request only from its
own frame, for an address of at most 2048 characters, and only right after a person's click where the browser can tell
(`navigator.userActivation`). That stops a script that asks on its own, not one that waits for a click or a key press
anywhere in the page: for a few seconds after it, the script can have any address opened, and an address can carry data out. The page's
scripts are therefore trusted as TalentHub's own code.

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
| `TALENTHUB_PAGE_TRIAL` | `false` | `true` serves the five tools and the page card |

## Errors

TalentHub's codes `NO_PERMISSION`, `NOT_FOUND` and `INVALID_INPUT` reach the user with the hub's message for them. The
one exception is `mcp_action`'s `ACTION_FAILED`: its message (up to 300 characters) goes to the page's failure handler,
never to the audit log. A
token or API failure, a script exception, a call over the time limit, or an answer that does not match the contract is
shown as `UPSTREAM_FAILED`; nothing TalentHub or Google wrote reaches the user or the audit log.
