---
issue: 23
description: "The talenthub connector reads TalentHub's answers as its source writes them: late SLA counts, real job statuses, the time-to-fill flag, and links of the page that open"
type: bug
focus: P1
spec: kb/specs/2026-12-25-talenthub-match-source.md
---

# The talenthub connector matches TalentHub's source

*Recorded in the words of the person who gave the work — 2026-12-25.*

> Bạn check thử source [sapp-talenthub-test] mới nhất xem bên source mcp-hub này của ta có cần điều chỉnh hoặc bổ sung thêm gì không

> uk, cứ dựa theo source code bên đó để điều chỉnh lại phía source mcp hub này cho chuẩn nhé

Type: bug · Focus: P1

## Reproduce

Compared with TalentHub's `main` at cc5d1db:

1. `talenthub_report`: the late count of every SLA step is empty. TalentHub sends the list of late cases, the hub reads
   a number.
2. `talenthub_jobs`: the tool suggests the status "Đang tuyển", which is only the label of TalentHub's screen; the stored
   status is "Mở", so the filter gives no job. "Due within N days" also keeps drafts and paused jobs.
3. `talenthub_report`: a job somebody was hired for is marked `closed`, though it may still be open.
4. The page card: a link of the TalentHub page (Meet, JD, portfolio) does nothing when clicked, because the frame allows
   no new tab.

## Expected

The figures, statuses and links read as they do on TalentHub. No candidate data reaches the model. TalentHub's own
repository is not changed here: its two buttons that ask through the browser's confirm box stay dead in the chat until
TalentHub asks inside the page.

## Test

The report test with TalentHub's real shape (a list of late cases), the job filter test with the real statuses, and a
click on a link in the page: red before the fix, green after.
