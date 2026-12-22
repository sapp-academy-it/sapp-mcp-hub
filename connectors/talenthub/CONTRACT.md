# TalentHub contract, version 1

The functions TalentHub's Apps Script provides to the hub. The hub calls them through the Apps Script API
(`scripts.run`) as one system account; TalentHub decides what the user may see, exactly as its web app does.
`src/contract.ts` checks every answer against this document: a field it does not name is dropped, an answer of another
shape is treated as a failure.

## Call

Each function takes **one** parameter:

```json
{ "version": 1, "caller": "ta.lead@sapp.edu.vn", "args": { } }
```

- `version`: the contract version. A version the script does not support → answer the code `UNSUPPORTED_VERSION`; the
  hub shows it as a failure of the source system, since the user can do nothing about it.
- `caller`: the email of the user in the chat, already authenticated by the hub. Use it wherever the web app uses
  `Session.getActiveUser()`: roles from `vai_tro`, permission checks with `coQuyen_`, the `nhat_ky` line.
- `args`: the tool's arguments, already validated by the hub (see each function).

## What every function must do

1. **Check who is calling.** The script runs as the account that called it, so `Session.getActiveUser().getEmail()`
   is the hub's system account. Refuse any other account: answer `NO_PERMISSION`. Keep the system account's email in a
   script property, not in the code.
2. **Apply the same permissions as the web app** for `caller`: no active role → `NO_PERMISSION`; a job the caller may
   not see → `NOT_FOUND` (so the answer does not reveal that the job exists).
3. **Return only the fields below.** No candidate name, email, phone, CV content or CV link, including inside free
   text such as an approval `title`: the hub cannot tell a name inside text, so the script must leave it out.
4. **Write the `nhat_ky` line** as the web app does, with the caller's email and a note that it came from Copilot.
5. **Answer with the envelope**, never by throwing on purpose:

```json
{ "ok": true, "data": { } }
{ "ok": false, "error": { "code": "NO_PERMISSION" } }
```

Error codes: `NO_PERMISSION`, `NOT_FOUND`, `INVALID_INPUT`. Any other code (`UNSUPPORTED_VERSION` included), a thrown
exception, or a call longer than the hub's time limit (`TALENTHUB_TIMEOUT_MS`, 30 seconds by default) is shown to the
user as "the source system is failing". Messages are not read: the hub shows its own text per code.

## Types

`Job`:

| Field | Type | From |
|---|---|---|
| `jobId` | string | `ma_job` |
| `title` | string | `ten_vi_tri` |
| `division` | string | `khoi` |
| `level` | string | `cap_bac` |
| `headcount` | integer ≥ 0 | `so_luong` |
| `status` | string | `trang_thai` |
| `openedOn` | `"yyyy-mm-dd"` or `null` | `ngay_mo` |
| `dueOn` | `"yyyy-mm-dd"` or `null` | `han_tuyen` |
| `daysLeft` | integer or `null` | days from today (Asia/Ho_Chi_Minh) to `dueOn`, negative when past |

Dates and times: build `yyyy-mm-dd` with `Utilities.formatDate(d, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd')` and date-times
with `d.toISOString()`. One value in another format makes the whole answer count as a failure, not only its row.

## Functions

### `mcp_listJobs`

- `args`: `{ "status"?: string, "division"?: string }`, each 1–40 / 1–80 characters, compared as equal to `trang_thai` / `khoi`.
- `data`: `{ "jobs": Job[] }`, the jobs the caller sees in the web app's job list.

### `mcp_jobOverview`

- `args`: `{ "jobId": string }`, matching `^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`.
- `data`: `{ "job": Job, "stages": [ { "stage": string, "applications": integer ≥ 0 } ] }`: one entry per stage of
  `QUY_TRINH`, in its order, counting the applications of that job the caller may see (an HM counts only stages 5–7).
- A caller who may see the job but not its applications gets the job with every count at 0.

### `mcp_overdueJobs`

- `args`: `{ "withinDays": integer 0–60 }`.
- `data`: `{ "jobs": Job[] }`: jobs the caller sees, not closed, whose `daysLeft` is ≤ `withinDays`, most overdue first.

### `mcp_pendingApprovals`

- `args`: `{}`.
- `data`: `{ "items": [ { "approvalId": string, "kind": string, "jobId": string | null, "title": string, "createdAt": ISO 8601 date-time with offset, like "2026-12-16T03:00:00Z" } ] }`:
  rows of `hang_duyet` waiting for a decision that the caller is allowed to decide.

## Trial: `mcp_renderPage`

Outside version 1: a trial the hub serves only when `TALENTHUB_PAGE_TRIAL=true`. It takes the same call shape and
answers with the same envelope and error codes.

- `args`: `{}`.
- `data`: `{ "html": string }`: the TalentHub web app page, built with the permissions of `caller`, 1 byte to 5 MiB
  (5,242,880 bytes) of UTF-8. Other fields are dropped.
- Unlike the functions above, the page holds candidate data. The hub shows it in a card only and never gives it to
  the model; TalentHub refuses the call outside `che_do = THU`.

## Deployment on the TalentHub side

1. Link the Apps Script project to the standard Google Cloud project of the hub's OAuth client; enable the Apps Script API there.
2. Add an **API executable** deployment, next to the web app deployment. Its deployment id goes to `TALENTHUB_DEPLOYMENT_ID`.
3. Share `ATS_Data` with the system account, and let it run the API executable.
4. The system account consents once to every scope the script uses; its refresh token goes to `GOOGLE_OAUTH_REFRESH_TOKEN`.

A breaking change to this document raises `version`, and the hub and the script change together.
