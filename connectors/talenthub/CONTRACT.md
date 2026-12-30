# TalentHub contract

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

1. **Check who is calling.** The script runs as the account that called it, so both `Session.getEffectiveUser()` and
   `Session.getActiveUser()` are the hub's system account. Refuse any other account: answer `NO_PERMISSION`. Keep the system account's email in a
   script property, not in the code.
2. **Apply the same permissions as the web app** for `caller`.
3. **Write the `nhat_ky` line** as the web app does, with the caller's email and a note that it came from Copilot.
4. **Answer with the envelope**, never by throwing on purpose:

```json
{ "ok": true, "data": { } }
{ "ok": false, "error": { "code": "NO_PERMISSION" } }
```

Error codes: `NO_PERMISSION`, `NOT_FOUND`, `INVALID_INPUT`. Any other code (`UNSUPPORTED_VERSION` included), a thrown
exception, or a call longer than the hub's time limit (`TALENTHUB_TIMEOUT_MS`, 30 seconds by default) is shown to the
user as "the source system is failing". Messages are not read: the hub shows its own text per code.

## Functions

Three functions, all served only when `TALENTHUB_PAGE_TRIAL=true`. TalentHub opens no other function to the hub: the
page's own api functions are reached through `mcp_action`.

### `mcp_renderPage`

The TalentHub page for `caller`, shown in a card.

- `args`: `{}`.
- `data`: `{ "html": string }`: the TalentHub web app page, built with the permissions of `caller`, 1 byte to 5 MiB
  (5,242,880 bytes) of UTF-8. Other fields are dropped.
- The page holds candidate data. The hub shows it in a card only and never gives it to the model.
- TalentHub answers when its `che_do` is `THU` (test) or `THAT` (official), and refuses with `NO_PERMISSION` for any other
  value; so does `mcp_action`. What a `caller` sees and may do follows their role in both, and in both the page's
  buttons write to the data TalentHub is using, which may be real in `THU` too. The mode decides where mail goes: to an
  internal mailbox in `THU`, to the candidates in `THAT`.
- A `caller` with no active role gets TalentHub's refusal page as `html`.

### `mcp_action`

It runs one api function of the web app page as `caller`: for a button of the page shown by `mcp_renderPage` (the hub's
shim gives that page `google.script.run`, and each call arrives here), and for the hub's two read tools, which always
ask `apiDanhSachJob` with no params and `apiBaoCao` with `[period, from, to, {}]`. Both must stay on TalentHub's allow
list. The hub reads the job statuses as stored (`Mở` is the open one) and `apiBaoCao`'s `sla[].qua` as a list, of which
only the length is used; tell the hub's side before changing either.

- `args`: `{ "fn": string, "params": array, "pressId"?: string }`; `fn` matches `^api[A-Za-z0-9_]{1,60}$`; `params` is an array of JSON
  values, at most 4 MiB (4,194,304 bytes) of UTF-8 as JSON text; the hub refuses more before calling, whatever way TalentHub counts. TalentHub decides which `fn` it runs for which `caller`, as
  the web app does; any `fn` it does not allow → `NOT_FOUND`, a caller who may not run it → `NO_PERMISSION`.
- `pressId`: 32 lower-case hex digits, new for each press of a button; the hub's read tools send none. For one `caller`
  and one `pressId` the api function runs **at most once**, also when two requests arrive together. TalentHub takes the
  id before it runs the function; when it cannot, it does not run it and answers `ACTION_FAILED`. A later request with
  the same id gets the code `ALREADY_SENT`, only here: the hub shows it as a result that is not known.
- `data`: `{ "result": <any JSON> }`: what the api function returned.
- Error codes: `NO_PERMISSION`, `NOT_FOUND` and `INVALID_INPUT` as for every function, and **`ACTION_FAILED`**, only
  here, with `error.message`: a string of at most 300 characters, the message the api function threw, or TalentHub's own
  line saying why it did not run it (busy, or this `caller` may only look, not write, through the hub). The hub gives it
  to the page's failure handler as is, so it must be written for the person who pressed the button and must hold no
  secret. The hub never logs it. An `ACTION_FAILED` with no message, a longer one or one that is not a string counts
  as a failure of TalentHub (`UPSTREAM_FAILED`), and `ACTION_FAILED` from any other function does too.
- The hub waits for this function up to 120 s (`mcp_renderPage`: `TALENTHUB_TIMEOUT_MS`, 30 s by default), never
  retries it and never keeps the answer. An action that may write must not be started twice by the same press.

### `mcp_actionStatus`

What became of one press, asked when the answer of `mcp_action` never came. It runs no api function.

- `args`: `{ "pressId": string }`, as in `mcp_action`.
- `data`: `{ "state": string }`: `RUNNING`; `DONE`; `FAILED` (the api function threw); `UNKNOWN` (Google cut the run off,
  so nobody knows how much it wrote); `NOT_RUN` (no such press remembered). Answering `NOT_RUN` closes the id: a request that arrives
  after it does not run. An id can be forgotten early, so the hub reads `NOT_RUN` as "not known", never as "did not run".
- The id belongs to its `caller`: asking about another user's press answers `NOT_RUN` and changes nothing of theirs.
- Ids are remembered for 6 hours at most, without the function's name, its params, result or message.
- It is a function of its own, not a field of `mcp_action`: a TalentHub without it fails the question, where an older
  `mcp_action` would ignore the field and run the action again.

## Deployment on the TalentHub side

1. Link the Apps Script project to the standard Google Cloud project of the hub's OAuth client; enable the Apps Script API there.
2. Add an **API executable** deployment, next to the web app deployment. Its deployment id goes to `TALENTHUB_DEPLOYMENT_ID`.
3. Share `ATS_Data` with the system account, and let it run the API executable.
4. The system account consents once to every scope the script uses; its refresh token goes to `GOOGLE_OAUTH_REFRESH_TOKEN`.

A breaking change to this document raises `version`, and the hub and the script change together.
