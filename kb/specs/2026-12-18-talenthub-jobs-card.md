---
description: "TalentHub job card: an MCP App card for the job-list tools, with an Open in TalentHub button"
---

# TalentHub job card (MCP App)

Intent: kb/intent/2026-12-18-talenthub-jobs-card.md

## Goal

1. A user who asks Copilot about jobs sees the answer as a card in the chat: each job with its title, division, status,
   headcount, due date and days left, styled like TalentHub. → AC1
2. The card sends the user to TalentHub to act: one button opens the TalentHub web app; the card itself changes
   nothing. → AC2
3. A client without MCP Apps support gets exactly the answer it gets today, and a connector without a card is not
   affected. → AC3

## Constraints

- The card shows only what the tool result already holds (the job fields of contract version 1). It holds no data of
  its own, never calls TalentHub or Google, and never shows a candidate's name, email, phone or CV.
- The card loads nothing from the network: no script, style or font from another site, so a host's sandbox and its
  content security policy do not break it. TalentHub's look is borrowed (colours, radius, spacing); the font falls
  back to the system font when Be Vietnam Pro is not installed.
- The card ships inside the hub image: no new service, no new port, nothing to configure.
- Text the card shows comes from the tool result and is rendered as text, never as HTML.
- The MCP Apps SDK version must work with the hub's MCP SDK 1.x (the 2.x line needs SDK 2).

## Acceptance criteria

1. When `talenthub_list_jobs` or `talenthub_overdue_jobs` is listed by a client, then the tool announces the card
   (`_meta.ui.resourceUri`) and the card resource can be read as `text/html;profile=mcp-app`. → AC1
2. When the card receives a tool result with jobs, then it shows one row per job in the order given, with title,
   division, status, headcount, due date and days left; a job past its due date stands out from the others. → AC1
3. When the result has no job, then the card says so in one line (for overdue jobs: none due within the window asked). → AC1
4. When the tool result is an error (no permission, TalentHub unavailable), then the card shows the same message the
   text answer shows, and no table. → AC1
5. When the user presses "Mở trong TalentHub", then the host is asked to open the link the tool result carries; a
   link that is not http or https is not offered. → AC2
6. When a client that does not support MCP Apps calls the tools, then the text content of the answer is the same as
   before this change. → AC3
7. When the hub serves only the `example` connector, then its tools and resources are the same as before. → AC3

## Risks to cover

1. A job title or division holding markup (`<img onerror=…>`, `</script>`): shown as text, nothing runs.
2. A `link` with another scheme (`javascript:`, `data:`) or missing: no button.
3. An empty list, a single job, and a long list (60 jobs): the card stays readable and the host can size it.
4. A `dueOn` of null and a `daysLeft` that is negative, zero or null.
5. Vietnamese text with diacritics and very long titles: no broken layout.
6. A tool result that arrives before the card has connected, or a second result for the same card.
7. The card resource read by a client that never called a tool: it is served the same for every user and holds no data.
8. A connector without a card: listing it adds no resource and no `_meta.ui` to its tools.

## To clarify

none. The owner approved the spec with its recommendations ("Duyệt spec, làm theo đề xuất, code đi"):

1. The card goes with `talenthub_list_jobs` and `talenthub_overdue_jobs` only; `talenthub_job_overview` and
   `talenthub_pending_approvals` keep their text answer.
2. The card is checked in a local MCP Apps host against the TalentHub test copy; the check in SAPP Copilot belongs to
   the deployment work, since LibreChat's MCP Apps support can differ in what it lets a card do (open a link, resize).

Learned while building (no AC changed): an MCP Apps host need not say which tool ran, so each job-list tool also sends
the card its mode and the TalentHub address in the result's `_meta`. The text answer stays the same, and the button
is there for an empty list too.
