---
issue: 9
description: "TalentHub mini apps: one mini app per TalentHub screen, list and HTML served by TalentHub per user, shown by the hub"
type: story
focus: P1
jira: SAPP-31202
spec: kb/specs/2026-12-18-talenthub-mini-apps.md
---

# TalentHub mini apps, one per screen, served by TalentHub

*Recorded in the words of the person who gave the work — 2026-12-18.*

Type: story · Focus: P1

**As** a SAPP staff member using Copilot, **I want** each TalentHub screen I am allowed to use to appear as its own mini app, looking like TalentHub, **so that** I can work with TalentHub from Copilot without opening the web app, and see only what my TalentHub role allows.

**Context.** Today the hub builds its one card (job overview) itself. The owner wants TalentHub to own the screens: TalentHub says which screens a person may use and hands over each screen's page; the hub fetches, keeps and shows them. One mini app = one TalentHub screen. The TalentHub side is its own intent in that repo.

**Acceptance criteria**
1. When a person opens the TalentHub mini apps in Copilot, then they see exactly the screens their TalentHub role allows, and a person with no role sees none.
2. When a person opens a mini app, then the screen shows with TalentHub's look, from the page TalentHub provides, filled with data within that person's rights only.
3. When TalentHub changes a screen's page or adds or removes a screen, then Copilot shows the change within a few minutes, without the hub being redeployed.
4. When a person calls a screen or its data that their role does not allow, then they are refused with a clear message, even if the screen was not in their list.
5. When TalentHub is slow or unreachable, then the person sees a clear message instead of a blank frame, and a screen that was shown before still opens.

**Out of scope**
- Building the screens themselves on the TalentHub side (its own intent in the TalentHub repo).
- Screens that show candidate personal data, and actions that change data.
- How Copilot lays out its Mini apps list (the Copilot owner's side).

**Appetite.** About 2 PRs on the hub side, a few days; the TalentHub side in parallel.

**Words of the person who asked → AC**

| Words of the person who asked | AC |
|---|---|
| "Luồng mà mini apps, sẽ chính là TalentHub trả luôn html về qua api, và phía server mcp app của ta sẽ lấy nó để show" | AC2, AC3, AC5 |
| "nếu là 1 màn khác thì sẽ là mini apps khác tuowng ứng với màn đó, như vậy bản chất cái list mini aps trong ảnh là screeen mini apps" | AC1, AC2 |
| "phân quyền thì cũng là phân quyền theo màn mini app" | AC1, AC4 |
| "làm theo cách 2 đi" | AC1, AC3 |

**Questions**
1. Does Copilot build its Mini apps list from each person's own tool list?
   - **Why this question:** the hub can give each person a different list; for example, if Copilot reads it once from a fixed setting, an HM sees the admin's screens.
   - **What each option means:** (a) per person: each sees only their screens; (b) fixed: everyone sees every screen, a forbidden one is refused when opened.
   - **Impact:** (b) keeps data safe through AC4 but lists screens a person cannot use.
   - **Recommendation:** build for (a), keep AC4 as the safety net. Because: the answer is the Copilot owner's, and AC4 protects data either way.
2. How long may a change on TalentHub take to appear in Copilot?
   - **Why this question:** one TalentHub call takes 3 to 6 seconds; for example, fetching the list and the page on every open makes each screen that slow.
   - **What each option means:** (a) 1 minute: changes show at once, opens are slow more often; (b) 5 minutes: most opens are instant.
   - **Impact:** a longer time delays a removed screen leaving the list; data is still checked on every call.
   - **Recommendation:** (b) 5 minutes. Because: the delay only affects the list, never the data.
3. Which screen comes first?
   - **Why this question:** one real screen must prove the chain end to end; for example, Approval center needs more data rules than Overview.
   - **What each option means:** (a) Overview; (b) Job postings; (c) Approval center.
   - **Impact:** Overview holds no personal data and every role sees some of it.
   - **Recommendation:** (a) Overview. Because: it proves the chain with the least data risk.
