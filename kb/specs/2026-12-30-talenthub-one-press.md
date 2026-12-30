---
description: "An id per press, mcp_actionStatus and a card that asks instead of reporting a failure, so one press writes at most once"
---

# One press, one write

Intent: kb/intent/2026-12-30-talenthub-one-press.md

## Goal

1. A press runs in TalentHub at most once. → What
2. A wait that ends without an answer is not shown as a failure. → What

## Constraints

- The hub keeps no state about presses: TalentHub answers, for the user who pressed only.
- The audit log still holds no arguments, results or ids.
- Any order of deployment is safe: a TalentHub without `mcp_actionStatus` must not run an action because it was asked.

## Acceptance criteria

1. When a button is pressed, then `mcp_action` gets a new id of 32 hex digits. → What
2. When the host gives up, the hub gets no usable answer, or the answer holds no result, then the card asks about the same id and does not run the action again. → What
3. When TalentHub is still running it, then the page stays waiting, with a notice above it, for about 7.5 minutes at most. → What
4. When the result is `DONE`, `UNKNOWN` or cannot be learned, then the same press in the same page asks again and does not run. → What
5. When the result is `NOT_RUN` or `FAILED`, then the same press runs again with a new id. → What
6. When the token is missing, expired or another user's, then the status tool refuses before TalentHub is asked. → What

## Risks to cover

1. A host that words its own timeout as an error result.
2. The same press sent again while the first is still being asked about.
3. A page replaced while the card is asking: the questions stop.
4. A status TalentHub's contract does not name.

## To clarify

- Not proven without a real host: that Copilot lets a card call the read-only status tool without asking the person.
- An error result whose status question gets no answer is shown as it came, and the press is not held back.
