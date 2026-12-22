---
description: "TalentHub mini apps: per-person screen list and screen pages served by TalentHub, shown by the hub, data checked on every call"
---

# TalentHub mini apps, one per screen

Intent: kb/intent/2026-12-18-talenthub-mini-apps.md

Owner's answers to the story's questions (2026-12-18, "theo đề xuất"): build for a per-person list with refusal as the safety net;
a change on TalentHub shows within 5 minutes; the first screen is Overview.

## Goal

1. A person sees, in the TalentHub connector, one mini app per TalentHub screen their role allows, and nothing else → AC1
2. Opening a mini app shows the page TalentHub supplies for that screen, and the page gets its data through the hub, as that person → AC2
3. TalentHub adds, removes or restyles a screen with no hub release; Copilot follows within 5 minutes → AC3
4. Every screen open and every data call is checked by TalentHub against the caller's role; a forbidden one is refused in plain words → AC4
5. A slow or failing TalentHub shows a message, never a blank frame, and a screen seen before still opens → AC5
6. The Overview screen works end to end against the TalentHub test copy → AC1, AC2

## Constraints

- **What TalentHub provides** (its own intent, in the TalentHub repo): (a) the list of screens a given email may use, each with a
  stable id, a title and a short description; (b) the page of one screen, a single self-contained HTML document, the same for every
  person; (c) one data call per screen action, taking the caller's email and returning JSON within that email's rights. All three
  refuse an email with no right in the same error shape the existing calls use. The hub's job-overview card and four read tools stay.
- **No personal data in a page.** A page is cached and may be shared between people; it carries layout and code only, data comes
  through data calls. Candidate name, email, phone, CV or CV link never leave TalentHub through these calls either.
- **Identity comes only from the request headers**, never from a tool argument or from the page. A screen id or action named by the
  page is data, checked against the list, not trusted.
- **The page runs in Copilot's sandboxed frame**: it can load nothing from outside unless declared; it reaches data only through the
  hub. The hub adds the bridge the page needs, so TalentHub does not bundle the MCP Apps SDK.
- **Cost and speed:** at most one TalentHub call per person per 5 minutes for the list, and one per screen per 5 minutes for a page;
  data calls are never cached across people. A page larger than 1 MB is refused.
- **Compatibility:** MCP SDK 1.x and MCP Apps 1.x as pinned today; the stateless HTTP mode stays.

## Acceptance criteria

1. When a person whose role allows Overview lists the connector's tools, then they see one Overview mini app with its title and description, and its page address → AC1
2. When a person with no TalentHub role lists the tools, then no mini app is listed and the existing read tools still are → AC1
3. When two people with different roles list the tools, then each list holds exactly their own screens → AC1
4. When the host reads a screen's page, then it gets TalentHub's HTML with the hub's bridge added, as a single document → AC2
5. When the page asks for its data, then the hub calls TalentHub's data call for that screen as the requesting person and returns the result to the page → AC2, AC4
6. When TalentHub adds, removes or changes a screen, then the list and page show the change at the latest 5 minutes later, with the hub still running → AC3
7. When a person opens or asks data for a screen not in their own list (by name, or by a crafted id), then they get a "no permission" message (for its page, a hub page saying so) and TalentHub is not asked for that screen's data → AC4
8. When TalentHub refuses a data call, then the person sees its no-permission message, not an error code → AC4
9. When TalentHub times out or fails while the list or a page was fetched before, then the last good copy is used; when there is none, then the list holds no mini app and a page read gets a hub page that says TalentHub is not answering (learned while coding: a page, not an error, so the frame is never blank) → AC5
10. When the page's data call fails, then the page shows a readable message in place of the data → AC5
11. When the Overview mini app is opened in the local test host against the test copy, then it shows TalentHub's numbers for that person → AC2

## Risks to cover

- A screen id with path or URI characters (`../`, `%2F`, uppercase, unicode, 200 characters): refused, never part of a `ui://` address.
- A list from TalentHub that is malformed: duplicate ids, missing title, wrong types, 1000 entries: bad entries dropped, the rest kept, the size capped.
- A page that is empty, not HTML, over 1 MB, or holds a `</script>` that could break the injected bridge.
- Two people listing at the same moment: one person's cached list never served to the other.
- A cache filled while TalentHub is down: an error is never cached as an empty list for 5 minutes; after a failure TalentHub is asked again at most every 30 seconds per person or page (learned while coding: a TalentHub without the calls must not slow every listing).
- A role removed in TalentHub: data refused at once even while the cached list still shows the screen.
- A data call whose arguments carry an `email` field: ignored, the header identity wins.
- A tool name for a screen colliding with an existing tool name.
- A host that reads the page before listing tools, or for a screen that has since been removed.
- Many people opening at once: TalentHub calls stay within the concurrency limit already in place.

## To clarify

- Criterion 11 waits for the TalentHub side: until TalentHub provides the three calls, the chain is proven against a fake TalentHub only.

- Whether Copilot reads the tool list per person (asked of the Copilot owner). Recommendation: no change to this spec either way; criterion 7 is the safety net.
- The TalentHub-side intent must agree on the exact names and shapes of the three calls. Recommendation: the hub writes them as a contract in this PR's plan and the TalentHub intent links to it, as with the existing read calls.
