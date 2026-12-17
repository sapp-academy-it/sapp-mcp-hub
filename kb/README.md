# `kb/` of this repo

Where the repo keeps its memory: requests, designs, decisions and the current state, so that people and later Claude Code
sessions do not have to guess. Set up by the `init-kb` skill of the `vibemaestro-sdlc` plugin; this file stands on its own, edit
it freely.

| Directory / file | Content | Kept up to date? |
|---|---|---|
| `intent/` | the original request in the words of the person who made it, 1-2 paragraphs; for a story: the story the owner approves | no: a one-time record |
| `specs/` | what must be true, derived from the story: goal, constraints, criteria, risks; the spec of an intent follows the shape below | yes, when the code teaches something (a living spec) |
| `plans/` | the how: one row per PR, the AC it delivers, what it depends on, what needs a signature; a living plan | yes, when the code teaches something |
| `decisions/` | one choice made, **with the options turned down** | no, but say so when one is replaced |
| `current-state.md` | the current state of the repo | **yes: the ONLY file that must always be true** |

**File names** in `intent/`, `specs/`, `plans/`, `decisions/`: `<YYYY-MM-DD>-<slug>.md`, the slug in lower case without accents,
digits and hyphens.

**`decisions/` reach the person editing:** a frontmatter `applyTo: "<glob>,<glob>"` makes the plugin remind of that decision
when someone edits a matching file, while its `status` is `live` (or the older `active`, same meaning). Without `applyTo` there
is no reminder.

**Lifecycle (frontmatter of any document):** `status: live | superseded | done | draft` (absent means `live`), and
`supersedes:` / `superseded_by:` (repo-relative paths; the two documents name each other). `draft`: not yet agreed or
approved. `live`: an open intent, a spec or decision in force, a plan being executed. `done`: an intent whose PR merged, a
plan whose tasks all merged, a one-off spec (port, rename, migration) that no longer describes the system, a one-time
decision fully carried out. `superseded`: replaced as a whole by `superseded_by`; a partial amendment is not supersession.
Check: `kb.py check [--strict]`.

**Finding things without reading them:** `kb.py find <words>` (superseded/done hidden unless `--all`), `kb.py list
[--type T] [--status S]`, `kb.py outline <file>` (line range and size of each section, to read one with offset/limit).

**Story** (an intent of type story, in the repository's language): the As / I want / so that line, context, numbered AC (each
"when … then …"), out of scope, appetite, a **Words of the person who asked → AC** part (the table the template writes: each row
one quote, as given | the AC it asks for, AC1, AC2 or AC1–AC3; every AC is in a row), at most 3 questions; it fits a phone
screen, with no command, file name or code. Each question has four labelled parts, each label opening a line:
**Why this question** (with one example), **What each option means**, **Impact**, **Recommendation** (with its reason). Check:
`kb.py check intent <date>-<slug>`: a missing or empty part, a words → AC part that is not that table, a quote with no AC, an
AC the story lacks or an AC in no row is red for a story new or with its body changed; a story on the merge base with its body
unchanged only warns. A short code word not explained in parentheses right after it (D24 (…)) and an AC not written as "when
… then" only warn.

**Shape of the spec of an intent:** five `## ` sections in any order: `## Goal` (each pointing to an AC, `→ AC<n>`),
`## Constraints` (security, cost, compatibility; not how it is built), `## Acceptance criteria` (behaviour-level, "when … then …",
each pointing to an AC), `## Risks to cover` (the risks the tests cover), `## To clarify`. No implementation, no command unless the
command is the behaviour; about two pages. An older spec of the earlier shape (`## Context`, `## Out of scope`,
`## Inputs and failure cases`, criteria as commands) only warns; a story's spec new or changed takes the new shape. Shape check:
`kb.py check spec <date>-<slug>`.

**Shape of `current-state.md`:** only the current state, overwritten, never appended to; no history (dates of measurements, PR
numbers, "used to…"), no how-to or experiment figures: details live in `specs/` and `decisions/`, this file only points to them.
It has a size limit. Check: `kb.py check current-state`.
