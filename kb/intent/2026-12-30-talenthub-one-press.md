---
issue: 27
description: "One press of a TalentHub page button writes at most once: the card sends an id per press and asks for its result instead of showing a failure"
type: task
focus: P1
spec: kb/specs/2026-12-30-talenthub-one-press.md
---

# One press of a TalentHub button writes at most once

*Recorded in the words of the person who gave the work — 2026-12-30.*

> uk bạn mở 2 isue ở 2 repo đó và code đi

Said of two issue drafts: this one, and issue 77 of `sapp-academy-ai/sapp-talenthub-test`, TalentHub's half.

Type: task · Focus: P1

## What

The card gives each press an id, `mcp_action` takes it, and when no answer comes the card asks TalentHub what became of
that press. The page says the result is not known yet instead of showing a failure.

## Why

Copilot or the hub can stop waiting while TalentHub is still writing. The user sees an error, presses again, and the data
is written twice or a candidate gets two emails. Not seen so far; needed before the buttons are opened to everyone.

## Check

`pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
