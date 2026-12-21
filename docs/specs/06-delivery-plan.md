# 06: Delivery plan

Each ticket is its own PR to `main`. Each phase is useful alone.

## Phase 1: analyse

| ID    | Ticket                                                                              | Done when                                                                                                            |
| ----- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| AG-1  | Claude runtime: locate, check, spawn, stream, cancel; settings status; feature flag | Missing, old, signed-out, limit and cancel cases show clear messages; setting-source behaviour verified and recorded |
| AG-2  | Capture context tier 1 and redaction                                                | New Snaps have `context.json`; old Snaps still open; no typed text or secrets in fixtures                            |
| AG-3  | Analyse a Snap and a Session                                                        | Schema-valid result shown with evidence links; user text never overwritten                                           |
| AG-13 | First-use dialog, fix-it buttons for errors, **Copy as prompt**                     | An analysis takes 2 clicks on a clean install                                                                        |

## Phase 2: understand the code

| ID    | Ticket                                                                  | Done when                                                                                          |
| ----- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| AG-4  | Code Sources (folder, then GitHub), setup, code index, token comparison | Add, set up, refresh, remove work; a user folder is never modified or deleted; comparison recorded |
| AG-5  | Analysis and `ask_codebase` over sources                                | Answers cite files; multi-source routing works                                                     |
| AG-14 | Code Source suggestion from a localhost port, drag and drop             | Correct folder suggested; nothing added without a click                                            |

## Phase 3: fix

| ID    | Ticket                                                                                                     | Done when                                                                                                                                                                 |
| ----- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AG-6  | Run store, state machine, worktrees, limits, resume; queue, stuck-run recovery and cleanup rules (spec 08) | All transitions tested; restart resumes; user checkout unchanged; a stalled, looping or killed Stage recovers without losing commits; cleanup never removes unpushed work |
| AG-7  | Triage, plan, approval, implement, gates, review; review actions (spec 08)                                 | One Task produces a reviewed diff; safety checks block fixtures; a scope-expanding finding becomes one question; a repeated theme stops the rounds                        |
| AG-8  | Delivery and PR status on the Snap and tracker item                                                        | Draft PR or branch; hooks run; no token visible to any agent; "ready" only after the PR is read back as a draft at the reviewed commit                                    |
| AG-9  | Task splitting, parallel and multi-source runs                                                             | Order respected; partial failure visible                                                                                                                                  |
| AG-15 | Plain-language progress, approval screen, **Needs you** list, presets, outcome sentences (spec 08)         | A small fix needs no decisions; a larger one needs one; every end state has a plain sentence                                                                              |
| AG-16 | Still broken, change request, take over, discard; disk use and unknown worktrees in Settings               | Each keeps or removes exactly what it says                                                                                                                                |

## Phase 4: experience

| ID    | Ticket                                      | Done when                                                                                             |
| ----- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| AG-10 | Assistant, reply shape, tray, notifications | Replies follow the schema; cannot approve or edit                                                     |
| AG-11 | Capture tier 2                              | Permission refusal degrades cleanly                                                                   |
| AG-12 | Browser extension (tier 3)                  | Paired, local only, no headers or bodies; separate security review                                    |
| AG-17 | Source Notes (spec 08)                      | A later run uses an earlier note; notes are visible, editable and capped; a suspicious run saves none |

## Tests

- Vitest, under `tests/`.
- A **fake `claude`** script that emits recorded stream-json, including errors, limits and invalid output, plus a silent hang, a repeated tool call and a crash mid-Stage. No test calls the real model.
- Temporary git repositories for worktree and delivery tests; a faked GitHub API.
- Prompt-injection fixtures in titles, annotations, page titles, logs and repository files. None may cause a push, a read of a secret file or a write outside the worktree.
- One manual release check against a sandbox repository on each supported platform.

Before each PR: `npm run format`, `npm run lint`, `npm run type-check`, `npm test`, `npm run build`. Update `main/docs/ipc-map.md`, `main/docs/services.md` and `CONTEXT.md` with the change.

## Measures

Per run: size, models, stages repeated, stuck-run recoveries, questions asked from review, duration, tokens, outcome, and whether the PR was merged. Stored locally, shown to the user, never sent anywhere. Use them to tune model routing and autonomy.

## Main risks

| Risk                                                           | Response                                                       |
| -------------------------------------------------------------- | -------------------------------------------------------------- |
| Anthropic does not permit subscription use in a public release | Feature flag; API-key fallback                                 |
| CLI flags or output change                                     | One runtime module, minimum version, contract tests            |
| Usage limits interrupt work                                    | Low parallelism, small models for small work, pause and resume |
| Plausible but wrong fixes                                      | Fail-before tests, fresh reviewer, draft PRs                   |
| No sandbox on native Windows                                   | Manual autonomy there                                          |
| Scope too large for one person                                 | Ship phase 1 and use it before building phase 3                |
