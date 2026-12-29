---
description: "No trial label on the TalentHub page card, tool description or answer; docs name both TalentHub modes, THU and THAT"
---

# TalentHub in the chat is no longer labelled a trial

Intent: kb/intent/2026-12-28-talenthub-official-label.md

## Goal

1. Nothing a user or the assistant reads about the TalentHub page calls it a trial.
2. The docs say in which TalentHub modes the two functions run, and what that means for real data.

## Constraints

- Compatibility: the setting keeps its name, `TALENTHUB_PAGE_TRIAL`, and its default, off. A server that has it set needs
  no change.
- The tools, the contract, permissions and what reaches the model do not change.

## Acceptance criteria

1. When the page opens in a card, then its bar holds the name TalentHub and the button to open TalentHub, nothing else.
2. When a client lists the tools and cards, then no title or description says "bản thử".
3. When the page tool answers, then its line says the page is open and gives TalentHub's address, without "bản thử".
4. When a person reads the docs, then they say TalentHub answers in `THU` and `THAT`, by the role of the signed-in user, and
   that in `THAT` the page holds real candidates and its buttons act for real.

## Risks to cover

1. The label left in one of the places: the card's bar, the card's document title, the card's title, the tool's
   description, the answer.
2. The setting renamed or its default changed by accident: the hub would stop serving TalentHub after a deploy.

## To clarify

none
