---
description: "NOT_RUN after a lost answer is treated as UNKNOWN; replaces the NOT_RUN part of criterion 5 of the one-press spec"
---

# A press TalentHub does not know

Intent: kb/intent/2026-12-30-talenthub-unknown-press.md

## Goal

1. The page never says an action did not run when it may have. → What

## Constraints

- TalentHub's answers do not change: `NOT_RUN` still closes the id.
- Replaces the `NOT_RUN` half of acceptance criterion 5 of `kb/specs/2026-12-30-talenthub-one-press.md`.

## Acceptance criteria

1. When the answer was lost and TalentHub says `NOT_RUN`, then the page is told the result is not known and to reopen it. → What
2. When the same press comes again in that page, then it does not run. → What
3. When TalentHub or the hub refused in its own words and the state is `NOT_RUN`, then those words are shown and the press may run again. → What

## Risks to cover

1. A refusal, such as "you may only look", hidden behind "not known".
2. A different press held back with the unknown one.

## To clarify

- Accepted: a press that truly never arrived also needs the page reopened before it can run.
- Not told apart: a host that words its own timeout as an error result, for an id TalentHub has already forgotten. The
  id would have to be dropped within about two minutes of the press.
