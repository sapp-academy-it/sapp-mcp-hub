---
issue: 31
description: "An error result without text is a lost answer: the card asks about the press and never calls it a failure by guess"
type: task
focus: P1
spec: kb/specs/2026-12-30-talenthub-empty-error.md
---

# An error without text is a lost answer

*Recorded in the words of the person who gave the work — 2026-12-30.*

> Tôi chưa gửi gì, Trợ lý có tin nhắn mới

Said with a message of the gateway team's assistant, in its words:

> khi lời gọi bị lỗi, thẻ chỉ nhận kết quả lỗi rỗng, không thấy được mã 503. Vì vậy thẻ đừng tự đoán: cứ gặp lỗi rỗng thì hỏi `talenthub_page_action_status` bằng mã cũ, chưa có kết quả thì báo «chưa rõ».

Type: task · Focus: P1

## What

An error result with no text takes the path of a lost answer: ask with the same id, tell the page what TalentHub says.

## Why

The gateway answers 503 to a fifth large request at once, and other failures on the way look the same to the card. It
said the action failed and let the same press run again, without knowing.

## Check

`pnpm typecheck && pnpm lint && pnpm test && pnpm build`
