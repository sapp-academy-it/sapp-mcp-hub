---
issue: 21
description: "Two TalentHub read tools for the model, through mcp_action with a function the hub fixes: the job list and the recruiting report, without candidate data or staff emails"
type: task
focus: P1
spec: kb/specs/2026-12-24-talenthub-read-tools.md
---

# TalentHub read tools for the model, through mcp_action

*Recorded in the words of the person who gave the work — 2026-12-24.*

> Nhưng mà,như trong ảnh thì k lấy đc mcp app thì ta vẫn có thể dùng mcp để lấy dữ liệu chứ nhỉ, hay là ta k có mcp đó?

> A+B

> Triển kahi đi

Type: task · Focus: P1

## What

Two tools the model may call, so it can answer about TalentHub in text where the page card cannot show or is not
wanted: the job list the asker may see, and the recruiting report for a period. Each calls TalentHub's `mcp_action`
with one api function the hub fixes (`apiDanhSachJob`, `apiBaoCao`), as the signed-in person, and gives the model
only named fields: no candidate data, no staff email.

## Why

After direction A (sapp-mcp-hub issue #19) the TalentHub connector serves only the page, so a client that cannot show
the card, or a question asked in words, gets nothing. The owner chose "A+B": remove the dead tools, then add read tools
over the one entry TalentHub opened, `mcp_action`, instead of per-need `mcp_*` functions. Asked which data may reach
the model (only figures and the job list, or candidate search with personal data too), the owner answered "Triển khai
đi" without choosing; this intent takes the narrower one, figures and the job list, and the spec asks again.
Depends on the PR of issue #19: wait for it to merge.

## Check

The two tools call `mcp_action` with exactly their fixed function and the signed-in email, never a function the
model names; the answers hold only the named fields (no candidate name, email, phone, no staff email); refusals and
failures read as for the other tools; the whole test suite passes.
