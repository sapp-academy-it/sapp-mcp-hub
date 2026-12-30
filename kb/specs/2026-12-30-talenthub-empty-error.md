---
description: "An error result with no text is handled as a lost answer by the page card"
---

# An error without text

Intent: kb/intent/2026-12-30-talenthub-empty-error.md

## Goal

1. The card never guesses that a press failed. → What

## Constraints

- An error with a text of its own is shown as before: a refusal must reach the person.

## Acceptance criteria

1. When an error result has no text, then the card asks about the same id, and says "not known" for `NOT_RUN`, `UNKNOWN` or no answer. → What
2. When it is not known, then the same press in that page does not run again. → What
3. When TalentHub says `FAILED`, then the person may press again. → What

## Risks to cover

1. No content, empty content and a blank text are the same case.
2. TalentHub cannot be asked either.

## To clarify

- Accepted: after a 503 of the gateway nothing was sent, yet the page must be reopened before the same press, since the card cannot see the 503.
- Not proven: that SAPP Copilot gives the card such an empty result; read from its code by the gateway team's assistant.
