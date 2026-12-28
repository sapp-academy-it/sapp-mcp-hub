---
issue: 25
description: "The TalentHub page in the chat no longer says it is a trial, and the docs say TalentHub also runs it on the official site"
type: task
focus: P1
spec: kb/specs/2026-12-28-talenthub-official-label.md
---

# TalentHub in the chat is no longer labelled a trial

*Recorded in the words of the person who gave the work — 2026-12-28.*

> Tôi cũng đã thay env và deploy hub, sao nó vẫn hiện là bản thử nhỉ?

Then, asked whether to open a pull request in the hub that removes the "Bản thử" label and the "bản thử" wording of the
TalentHub tools:

> Thôi cứ làm PR sửa source hub trước đã nhé

Type: task · Focus: P1

## What

The page card, the page tool's description and its answer stop saying "bản thử". The docs stop saying that TalentHub
runs the hub's two functions only in its test mode (`THU`): since 2026-12-28 it runs them in `THU` and `THAT`.

## Why

The label is fixed text, so it stays whatever TalentHub the hub is set to. On the official TalentHub, where the page
shows real candidates and its buttons send real mail, it tells people that pressing them is only a try.

## Check

`pnpm test`: the tests on the card's bar, the tool's description and its answer are red before the change, green after.
