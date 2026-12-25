---
description: "Late SLA cases counted from TalentHub's list, job statuses as stored (screen labels accepted), time to fill marked filled instead of closed, page links opened by the host"
---

# The talenthub connector matches TalentHub's source

Intent: kb/intent/2026-12-25-talenthub-match-source.md

## Goal

1. The report says how many cases are late at each SLA step.
2. Asking for open jobs gives the open jobs, whether the question uses TalentHub's stored status or its screen label.
3. A job somebody was hired for is not presented as closed.
4. A link clicked in the TalentHub page opens through the chat.

## Constraints

- Privacy: the list of late cases names candidates by id; only its length may leave the hub's connector.
- Security: the page frame's sandbox stays `allow-scripts` only. The card opens an address only for its own frame, only
  http or https, and only right after a person's click where the browser can tell.
- Compatibility: contract version 1 does not change, and TalentHub needs no change.

## Acceptance criteria

1. When TalentHub's report holds a list of late cases for a step, then the step's late figure is the length of the list,
   and nothing of the cases reaches the model.
2. When the status filter is "Mở" or "Đang tuyển", then the jobs stored as "Mở" are given; "Bản nháp" gives "Nháp";
   any other status is matched as TalentHub stores it, without regard to case.
3. When jobs due within N days are asked for, then only jobs stored as "Mở" are given.
4. When the report gives time to fill by job, then a job somebody was hired for is marked filled, and nothing says closed.
5. When a person clicks an http or https link in the page, then the host is asked to open it; when the host refuses, the
   card shows the address as text.
6. When a link has another scheme, or the message comes from another window, or no person has just clicked, then nothing
   is opened.

## Risks to cover

1. A late list that is empty, missing, or holds candidate ids.
2. A paused, draft, closed or cancelled job past its due date.
3. A `javascript:`, `data:`, `mailto:` or relative link; a click on an element inside the link; a click the page
   already handled.
4. An open request from another window, of a wrong shape, or with a very long address.
5. A script in the page asking to open an address with no click, which could carry candidate data away.

## To clarify

none
