---
issue: 29
description: "A press TalentHub does not know is shown as not known and held back, never as \"did not run, press again\""
type: task
focus: P1
spec: kb/specs/2026-12-30-talenthub-unknown-press.md
---

# A press TalentHub does not know is not "not run"

*Recorded in the words of the person who gave the work — 2026-12-30.*

> okay thế cứ làm trước nhwungx gì có thể làm ở 2 source mcp hub và talenhub đi

Said after the gateway team's assistant reviewed issue 27: when the id is not in the cache, the card should say the
result is not known and to reopen the page, not that the action did not run.

Type: task · Focus: P1

## What

After a lost answer, `NOT_RUN` from TalentHub is told to the page as `UNKNOWN` is, and the same press does not run again.

## Why

TalentHub keeps ids in a cache that Google may empty early. A press that ran could be reported as not run, and the user
would press again: a second write, or a second email to a candidate.

## Check

`pnpm typecheck && pnpm lint && pnpm test && pnpm build`
