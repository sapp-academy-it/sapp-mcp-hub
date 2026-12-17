---
description: "Read-only TalentHub connector over the Apps Script API, with the mcp_* contract TalentHub must implement"
---

# TalentHub connector, read only

Intent: kb/intent/2026-12-17-talenthub-read.md

## Goal

1. A user in SAPP Copilot asks about recruiting and gets an answer from TalentHub that matches what TalentHub would show that same user. → AC1
2. TalentHub stays the only place that decides permissions and business rules; the hub never reads the Sheet and never filters by role. → AC2
3. When TalentHub refuses, fails, is slow or misconfigured, the user gets a short clear message and nothing internal leaks. → AC3
4. The TalentHub side has an exact, versioned description of the `mcp_*` functions to build, so both sides can be built and tested apart. → AC4
5. Enabling the connector without its settings stops the hub at start, and the example connector keeps working without them. → AC5

## Constraints

- No secret in the repo: the OAuth client, the system account's refresh token and the script id come from environment variables.
- The user's email sent to TalentHub comes from the authenticated identity only, never from a tool argument.
- Tools return no candidate email, phone, CV content or CV link, and no candidate names.
- The audit line and any error text never carry tool arguments, TalentHub data or Google's error text.
- Calls to the Apps Script API go through the hub's concurrency cap and a time limit; one user's repeated reads may be served from a short cache.
- The hub keeps working with only the example connector when no TalentHub settings exist.

## Acceptance criteria

1. When a user calls `talenthub_list_jobs` (optionally filtered by status or division), then the hub calls `mcp_listJobs` with that user's email and the filter, and returns the jobs TalentHub returned, each with id, title, division, level, headcount, status, open date, due date, days left and a link to TalentHub. → AC1, AC2
2. When a user calls `talenthub_job_overview` with a job id, then the result shows that job and the number of applications in each recruiting stage, and no list of candidates. → AC1
3. When a user calls `talenthub_overdue_jobs` with a number of days (default 7, 0 to 60), then the result lists the open jobs whose due date is past or within that many days, as TalentHub computed them. → AC1, AC2
4. When a user calls `talenthub_pending_approvals`, then the result lists the approval items waiting for that user (id, kind, job id, title, created time). → AC1, AC2
5. When TalentHub answers with an error code (`NO_PERMISSION`, `NOT_FOUND`, `INVALID_INPUT`), then the user sees the hub's message for that code and nothing TalentHub wrote. → AC3
6. When the token request fails, the Apps Script API answers with an error, the script throws, the call exceeds the time limit, or TalentHub returns data that does not match the contract, then the user sees the `UPSTREAM_FAILED` message and the audit line says `UPSTREAM_FAILED`. → AC3
7. When the same user repeats the same read within the cache time, then TalentHub is called once; another user's identical read calls TalentHub again. → AC3
8. When `HUB_CONNECTORS` enables `talenthub` and one of its settings is missing, then the hub stops at start naming the missing variables; with only `example` enabled, the hub starts without them. → AC5
9. When the TalentHub side reads `connectors/talenthub/CONTRACT.md`, then it finds for each `mcp_*` function its parameters, the exact result shape, the error envelope, the caller check it must do and the contract version. → AC4

## Risks to cover

1. A tool argument that tries to choose the user (an `email` field): refused by the schema, and the email sent is still the authenticated one.
2. TalentHub returning extra fields (for example a candidate's phone): dropped before the result reaches the model.
3. TalentHub returning a wrong shape, `null`, or an unknown error code: treated as `UPSTREAM_FAILED`.
4. A script exception whose message holds personal data: not shown, not logged.
5. The access token expiring between calls, and two calls refreshing it at the same time: one refresh, both calls succeed.
6. Google answering 401/403/429/5xx, or not answering within the time limit: `UPSTREAM_FAILED`, no hang.
7. Odd job ids (empty, very long, with `/` or unicode) and out-of-range day counts: refused as invalid input before any call.
8. Cache keyed so one user can never get another user's result.

## To clarify

- Who builds the `mcp_*` functions in TalentHub, and when. Recommendation: a separate intent in the TalentHub repo, made from `CONTRACT.md`, by its team or by IT with their approval; this PR does not touch that repo.
- A call against a real TalentHub copy needs that work plus the Google Cloud project, the system account and its OAuth consent (open point 4 of the plan). Recommendation: merge this PR on fakes, and verify live in a follow-up once the TalentHub side is ready.
- Cache time for reads. Recommendation: 30 seconds, configurable, because TalentHub itself caches roles and jobs for 60 seconds.
