---
description: "talenthub_jobs and talenthub_report: the model reads the job list and the recruiting report through mcp_action with a fixed api function, named fields only, no candidate data or staff email"
---

# TalentHub read tools for the model, through mcp_action

Intent: kb/intent/2026-12-24-talenthub-read-tools.md

## Goal

1. The model can answer "which jobs are open / overdue / for division X" from `talenthub_jobs`, within what the asker
   may see on TalentHub. → AC1
2. The model can answer recruiting figures for a period (needs, filled, on time, time to fill, by source, by level, SLA
   by step, overdue by division, hires per TA) from `talenthub_report`, within what the asker may see. → AC1
3. No candidate data and no email of anyone reaches the model through these tools. → AC2
4. The model can never choose which TalentHub function runs. → AC2

## Constraints

- Security: each tool calls `mcp_action` with one api function fixed in the hub (`apiDanhSachJob`, `apiBaoCao`);
  nothing in the tool's arguments names a function. `talenthub_page_action` and its token rule do not change.
- Security: the answer is built from a list of named fields; any other field TalentHub returns is dropped. Staff are
  shown by name only; an email-looking value in a name field is dropped.
- Privacy: the audit line holds no argument or result, as for every tool.
- Compatibility: served with the page tools when `TALENTHUB_PAGE_TRIAL=true` (TalentHub runs `mcp_action` only in its
  `THU` mode); TalentHub needs no change (both functions are on its allow list).
- Cost: one TalentHub call per tool call; the report may take long, so it waits as long as a page action (120 s).

## Acceptance criteria

1. When the model calls `talenthub_jobs` (optionally with a status, a division, or "overdue within N days"), then
   TalentHub's `mcp_action` runs `apiDanhSachJob` as the signed-in person and the model gets, per job: id, title,
   division, level, headcount, status, opened on, due on, days left, SLA days and TA in charge (names); the filter is
   applied by the hub. → AC1
2. When the model calls `talenthub_report` with a period (this month, this quarter, this year, to date, or from/to
   dates), then `mcp_action` runs `apiBaoCao` for that period as the signed-in person and the model gets the period,
   the headline figures, time to fill by job, source and level, SLA by step, overdue jobs by division, the funnel and
   hires per TA (names), and TalentHub's note. → AC1
3. When TalentHub returns extra fields (a candidate name, an email, a JD link, a filter list of staff emails), then
   none of them reaches the model. → AC2
4. When TalentHub refuses (`NO_PERMISSION`, `NOT_FOUND`), fails, or answers `ACTION_FAILED`, then the model gets the
   hub's message for that code, as for the page; an answer of an unexpected shape is `UPSTREAM_FAILED`. → AC1
5. When any argument tries to add a function name or other fields, then it is refused before TalentHub is asked. → AC2

## Risks to cover

1. A job row with a candidate name or phone in an extra field, and a `link_jd`: dropped.
2. A TA name field that holds an email (no name in `vai_tro`): dropped or shown without the email.
3. Report period `tuy` with a missing, reversed or malformed date; dates far in the past or future.
4. A huge job list (hundreds of rows): capped, with the count of the rest.
5. TalentHub answering `ACTION_FAILED` with a message: the model gets the hub's own text naming both causes, not that message (To clarify 2).
6. `apiBaoCao` returning nulls where numbers are expected (no data in the period).
7. Two people asking at once: each gets their own TalentHub call, nothing shared.
8. Arguments with extra keys (`fn`, `token`, `caller`): refused.

## To clarify

1. Which data may reach the model. This spec takes the narrower choice: the job list and the report, no candidate data
   (no `apiTimUv`, no per-candidate view). Recommendation: keep it; a candidate search for the model would put personal
   data of candidates into the chat history and the model provider's logs, which needs the owner's explicit yes.
2. `ACTION_FAILED` text. The page shows TalentHub's own message to the person who pressed a button. For these tools the
   model gets a hub text instead, since the message was written for a person on the page. Learned from the code:
   `apiBaoCao` and `apiDanhSachJob` throw on a missing right too, so that text names both causes (no right to that
   part, or TalentHub failing) rather than only "the system is failing".
3. The overdue filter replaces `talenthub_overdue_jobs` from the job list's own due date and days left; it is computed
   by the hub from TalentHub's due date, in the Asia/Ho_Chi_Minh day. Recommendation: accept.
