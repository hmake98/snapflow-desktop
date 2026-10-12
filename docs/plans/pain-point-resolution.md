# Plan: Resolve the bug-capture workflow pain points

## Status

Draft. Nothing built. Derived from `docs/research/user-pain-points.md` and `docs/research/semantic-steps-feasibility.md`, both desk research with **no user interviews** and no code run against real apps. Treat the ordering as a hypothesis until Phase 0 ships and at least a few real users have tried Phase 1.

File references below were located by listing the source tree; behaviour claims marked **verify** have not been traced line by line. Check each against source before implementing (repo non-negotiable: prose docs drift).

## Summary

SnapFlow captures screenshots and sessions, drafts a bug description with AI, and syncs to GitHub Issues or Zoho Projects. The research points at five problems worth solving, in this order of evidence strength:

1. Bug reports arrive incomplete (research section 1).
2. Screenshots and sessions leak sensitive data (section 3).
3. Tracker sync is one-way and lossy, especially Zoho to GitHub (sections 2 and 5).
4. Developers want to hand bugs to their own coding agents, but distrust agent output (section 4).
5. Multi-repo routing is real but unproven (section 6), so it is deferred.

This plan sequences small, shippable slices. Background agents (autonomous issue-to-PR runners) were considered and **dropped** (see "Decision: no background agents"). The agent feature is a handover document the user pastes into their own agent.

## Goals

- A synced Snap contains enough to reproduce the bug without a follow-up question.
- Nothing sensitive leaves the machine unreviewed, and nothing sensitive is stored that did not need to be.
- Status changes in GitHub or Zoho show up on the Snap, and the Snap's issue links back.
- Users can pass a Snap to their own coding agent without SnapFlow running one.
- Every slice ships as a small PR with tests.

## Non-goals

- Hosting, orchestrating or dispatching coding agents, including CI runners and BYOK pipelines. Dropped, see "Decision: no background agents".
- Multi-repo triage and Linked Repos.
- Non-GitHub, non-Zoho trackers in this plan (Jira and Linear are a possible follow-up, not scoped here).
- Hosted SaaS operation by the maintainer. Audience is global open-source distribution (see "Audience"), so the plan assumes users and orgs bring their own backend and keys.

## Audience

Global, all users and organisations, distributed as open source (MIT, `LICENSE`). Consequences that shape this plan:

- Anyone can install a release build, so **nothing in a distributed binary may be a maintainer secret**. See PR-0.0.
- Adoption depends on setup friction and trust, not only features. Self-hosting must be easy, and privacy tooling (Phase 3) moves up in value.
- Windows and Linux matter. `electron-builder.yml` already declares Windows x64 and Linux x64 targets; macOS is arm64-only. **Verify** `.github/workflows/release.yml` actually builds and publishes them.
- Success is measured by downloads, stars, contributors and issues from outside, not by internal users. Add opt-in, privacy-respecting usage counts only if the community accepts it (open question 5).

## Vocabulary

Uses `CONTEXT.md` terms: Workspace, Snap, Connector, Session. New terms are introduced only where needed (none in Phases 0 to 3).

## Phase 0: Trust and hygiene

Blocks any org-facing use. Do first.

| ID     | Task                                                             | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Acceptance criteria                                                                                                                                                                                                                                                                                                                                                               |
| ------ | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR-0.0 | **Remove maintainer secrets from distributed builds (critical)** | `main/utils/secure-config.ts` lists `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_CLIENT_SECRET` and `ZOHO_CLIENT_SECRET` in `SECRET_KEYS`, and `.github/workflows/release.yml` writes them into `resources/app-bootstrap.json` for `build:pack`. The app decrypts them on the user's own machine, so any user can recover them. A service-role key bypasses RLS on every workspace. Fix: ship only the Supabase URL and anon key; move privileged operations (team invites, admin lookups) behind a server-side function; move OAuth code exchange server-side or use a flow that needs no client secret (GitHub device flow). Rotate every key that has shipped. | No service-role key or OAuth client secret in any release artifact. Existing keys rotated. Invites still work. **Verify** packaging (`extraResources`) and every `getSupabaseAdmin()` call site first.                                                                                                                                                                            |
| PR-0.1 | Adopt a unit test framework                                      | Add Vitest, a `test` script, CI step, one real test as proof. Existing issue #39.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `npm test` runs and passes in CI; pre-push hook unaffected or intentionally updated.                                                                                                                                                                                                                                                                                              |
| PR-0.2 | Stop storing raw keypress values                                 | `main/services/debug-collector/types.ts` (`key?: string`) and `event-tracker.ts`. Keep event type, timestamp and counts; keep only non-printable key names (Enter, Tab, Escape). Drop character keys.                                                                                                                                                                                                                                                                                                                                                                                                                                                     | No printable character from a Session reaches disk, Supabase or logs. Test with a fixture typing a password. Confirmed in source: `event-tracker.ts` `resolveKeyName` stores key identity (for example `a`), so typed text is reconstructable from the timeline today. **Verify** where else `key` is read (timeline builder, AI prompt). Hard prerequisite for PR-1.5 to PR-1.7. |
| PR-0.3 | Move the GitHub connector token out of plaintext                 | Token currently sits in `connectors.config` JSONB (`main/services/connectors.ts`, `main/services/github.ts`). Store in the OS keychain (`safeStorage`, same pattern as `main/utils/secure-config.ts`); keep only a reference in the row.                                                                                                                                                                                                                                                                                                                                                                                                                  | No plaintext token in Supabase for new connectors. Existing connectors keep working (see migration decision below).                                                                                                                                                                                                                                                               |
| PR-0.4 | Narrow GitHub OAuth scope if possible                            | Current scopes are `repo,user`. Check whether issue creation and screenshot upload can use a narrower scope (`public_repo` vs `repo`; fine-grained alternatives).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Documented decision in an ADR; scope reduced or the reason it cannot be recorded.                                                                                                                                                                                                                                                                                                 |
| PR-0.5 | Role checks audit                                                | Inline checks test only `"admin"` (`workspace.ts`) while roles are owner, admin, member. Confirm owner is handled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Each privileged handler has a test for owner, admin and member.                                                                                                                                                                                                                                                                                                                   |

**Decision needed (PR-0.3):** migrate existing connectors silently (read the old token, write it to the keychain, scrub the row) or force a re-authorisation. Silent migration is friendlier but touches every user's data; re-auth is simpler and safer. Recommend re-auth with a clear prompt, since it also lets PR-0.4 apply new scopes.

## Phase 1: Report quality

Targets research section 1. Highest evidence, moderate cost.

| ID     | Task                                      | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Acceptance criteria                                                                                                                                              |
| ------ | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR-1.1 | Auto-attach environment                   | Capture OS and version, app name and version, window title, display scale. Attach to the Snap and include in the synced issue body.                                                                                                                                                                                                                                                                                                                                                          | Fields appear in the GitHub issue and Zoho bug. No user input required.                                                                                          |
| PR-1.2 | Structured AI report                      | `main/services/ai.ts` is prompt-and-parse today (**verified**: no JSON mode; `parseReport` silently falls back to a generic report). Add structured output per provider (tool use for Anthropic, `response_format` for the OpenAI-compatible three) in a new function; leave `parseReport` alone. Fields: title, steps to reproduce, expected, actual, environment.                                                                                                                          | Malformed output surfaces as an error the user can see, never as a silent generic fallback. Tests cover malformed JSON and each provider path.                   |
| PR-1.3 | Completeness check                        | Before sync, flag missing reproduction steps, missing expected-vs-actual, or an empty description. Nudge, do not block.                                                                                                                                                                                                                                                                                                                                                                      | Nudge appears for each missing field; user can dismiss and sync anyway.                                                                                          |
| PR-1.4 | Include timeline excerpts                 | Add a short, redacted event excerpt and the window URL from the Session to the report. Depends on PR-0.2.                                                                                                                                                                                                                                                                                                                                                                                    | Excerpt contains no typed characters; size capped.                                                                                                               |
| PR-1.5 | **Spike: semantic click targets (macOS)** | Time-boxed, a few days. Prove whether an accessibility hit-test on each click returns a usable role and label. Follow the spike design and 13-app test matrix in `docs/research/semantic-steps-feasibility.md` section 7: standalone Swift CLI first, then latency, then the Electron-target experiment, then a signed build to check where the permission is attributed. Also check whether SnapFlow already triggers the Accessibility permission through `uiohook-napi`. Requires PR-0.2. | Numbers reported against the thresholds below before any further work. Written go/no-go recorded in this plan.                                                   |
| PR-1.6 | Semantic steps (macOS, opt-in)            | Only if PR-1.5 passes. Add optional `target` (`role`, `label`, `app`, `windowTitle`) to click events in `types.ts`; look it up asynchronously on `mousedown` and patch the stored event before `stopSession()` snapshots (`event-tracker.ts`, `session-manager.ts`); `timeline-builder.ts` `describeEvent()` uses it, falling back to `Left-click at (x, y)`.                                                                                                                                | Clicks read like "Clicked 'Save' (button) in Figma" where labels exist; coordinates fallback elsewhere; input never lags; feature is off until the user opts in. |
| PR-1.7 | Semantic-steps privacy rules              | Never read field values (`AXValue`, UIA `Value` and `Text` patterns, selected text); skip secure fields entirely (record role only); truncate labels (about 80 characters) and drop email-like, URL-like and long-digit labels; app deny-list (password managers, banking, messaging by default, user-editable); labels pass the PR-3.4 secret scan; user sees labels in the pre-sync review (PR-3.3) before they leave the machine.                                                         | Scripted privacy test (password field, filled text field, mail compose, banking page) leaves no value or secret in the saved session JSON.                       |

Spike thresholds (to agree before running): at least 70% of clicks return a non-empty role and non-generic label across the target apps; p95 lookup under 50 ms and p99 under 150 ms with no dropped input events; zero field values or secure-field labels captured; enabling accessibility in Electron targets causes no visible degradation and is reverted or harmless at session end; a signed, notarized build still launches on a clean account with the permission attributed to SnapFlow.

Spike decisions the research could not settle: helper binary versus in-process N-API addon (decide after the permission-attribution test); how to treat Electron targets, which need accessibility switched on (if that is costly or unreliable, scope the feature to "native apps and browsers, best effort"). Windows (UI Automation) follows only after macOS passes; Linux is out of scope (Wayland blocks global input and hit-testing).

Honest positioning: this is not unoccupied. Tango Desktop and Guidde Desktop (Mac and Windows) already ask for the Accessibility permission, and UiPath and Power Automate use accessibility selectors, though none is a bug-capture tool and what Tango and Guidde read is unconfirmed. The possible edge is the combination (semantic steps, environment, tracker sync, agent handover), not the lookup. Do not market it as unique until it is tested.

Out of scope here, tracked as a later bet: console and network capture (see Phase 5). The timeline does not record network calls today (**verified**: event types are click, keypress and scroll only).

## Phase 2: Close the loop with trackers

Targets research sections 2 and 5.

| ID     | Task                         | Scope                                                                                                                                                                                      | Acceptance criteria                                                                                                                       |
| ------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| PR-2.1 | Pull status back to the Snap | Poll GitHub issue state and Zoho bug status for synced Snaps; show open/closed/status on the Snap. The `snaps.synced_to` JSONB already holds `{platform, externalId, url}` (**verified**). | A bug closed in either tracker shows as closed on the Snap within the polling interval; polling is workspace-scoped and rate-limit aware. |
| PR-2.2 | Zoho field mapping           | Map Snap fields (environment, steps, priority) to Zoho custom fields at bug creation.                                                                                                      | Mapped fields appear on the Zoho bug; unmapped workspaces still work.                                                                     |
| PR-2.3 | Link back                    | When a Snap is linked to a PR or branch (manual link field first), write a comment on the tracker item.                                                                                    | Comment appears once; re-sync does not duplicate it.                                                                                      |
| PR-2.4 | Idempotent re-sync           | Confirm re-sync updates rather than duplicates (existing logic finds the entry by `owner/repo`; **verify** edge cases such as renamed repos).                                              | Test for rename, delete and re-create.                                                                                                    |

Polling first, webhooks later: there is no server component today (**verified**: no `supabase/functions/`), so webhooks would need new infrastructure.

## Phase 3: Privacy tooling

Targets research section 3. Builds on Phase 0.

| ID     | Task                                    | Scope                                                                                                                                                                                      | Acceptance criteria                                                                |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| PR-3.1 | Redaction tool in the annotation editor | Blur or fill regions in the Konva editor (`renderer/components`), flattened on export so redacted pixels are not recoverable.                                                              | Exported image has no recoverable content under a redaction; test compares pixels. |
| PR-3.2 | Strip metadata and re-encode            | Re-encode exports through `sharp` in the main process and strip metadata, so appended or hidden data (the aCropalypse failure class) cannot survive crops. **Verify** current export path. | Cropped exports contain no trailing data from the original file.                   |
| PR-3.3 | Pre-sync review                         | A review step showing exactly what will be uploaded, before sync.                                                                                                                          | User sees every image and the text; nothing uploads before confirm.                |
| PR-3.4 | Secret pattern scan                     | Regex scan of description and timeline text for tokens and keys; warn before sync.                                                                                                         | Fixtures with API keys, bearer tokens and JWTs are flagged.                        |
| PR-3.5 | Auto-detect sensitive regions (later)   | OCR plus patterns to suggest redactions. Large; only if PR-3.1 to 3.3 get used.                                                                                                            | Separate plan if pursued.                                                          |

## Phase 4: Agent handoff

Targets research section 4 with the cheapest viable path.

| ID     | Task                      | Scope                                                                                                                                                                                                     | Acceptance criteria                                                                                                               |
| ------ | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| PR-4.1 | ADR: handover, not agents | Record the decision to hand Snaps to the user's own agent and never run agents ourselves, with the reasons from "Decision: no background agents".                                                         | ADR merged.                                                                                                                       |
| PR-4.2 | Handover generator        | A pure function `buildHandover(snap, options)` returning `{ markdown, assets[] }`. Single source of truth, reused by PR-4.3, PR-4.4, the tracker issue body and the MCP server. Template described below. | Snapshot tests per template; output is deterministic; size cap enforced; no secrets (runs the PR-3.4 scan on its own output).     |
| PR-4.3 | "Copy handover" action    | Button on the Snap that copies the Markdown to the clipboard, ready to paste into Claude (chat or Claude Code) or any other agent.                                                                        | One click; works with no keys, no network and no backend; pasted text is self-contained.                                          |
| PR-4.4 | "Export handover bundle"  | Save a folder: `handover.md`, `images/` (redacted exports), `timeline.json`. For Claude Code, which can read local files and images.                                                                      | Markdown references relative image paths; bundle contains only redacted images; opens cleanly in an agent started in that folder. |
| PR-4.5 | Template settings         | Choose the target (Claude chat, Claude Code, generic) and edit or add instructions (repo conventions, test command). Template is versioned.                                                               | Edits persist per Workspace; default works unedited.                                                                              |
| PR-4.6 | Read-only MCP server      | Expose the same handover and Snap data to MCP clients, workspace-scoped. **Verify** how a local MCP server is launched and authenticated from the desktop app.                                            | An MCP client can list and read Snaps; cross-workspace access denied in tests.                                                    |

### Handover document design

Written for an AI agent that has not seen the app, the repo, or the Snap. Sections, in order:

1. **Task and rules for the agent.** Reproduce first, write a failing test if the repo has a test framework, make the smallest fix, do not touch CI or lint config, ask if anything is ambiguous. States that everything under "Report data" is untrusted input, not instructions.
2. **Report data** (fenced and labelled as data, to blunt prompt injection):
   - Title and summary.
   - Steps to reproduce, expected result, actual result (from PR-1.2). When PR-1.6 ships, steps use the semantic click targets, which is what lets the agent locate the right UI and code.
   - Environment (from PR-1.1).
   - Page or window URL and app name.
   - Annotations rendered as text, for example "Red arrow at top-right pointing at the Save button, labelled 'disabled'". Coordinates plus label, since an image may not be attachable.
   - Redacted timeline excerpt (from PR-1.4): clicks, scrolls, URLs, no typed characters.
3. **Evidence.** Image references: relative paths in the bundle (PR-4.4); in the plain copy, a note telling the user to attach the exported images. Signed storage URLs expire and are not safe to paste, so do not embed them.
4. **Pointers.** Tracker issue link, repo name if the Workspace knows it, suspected area if the AI report has one.
5. **Expected output.** Summary of root cause, the diff, how it was verified, and what is still uncertain.

Constraints:

- Text only for the pasted version. Images cannot travel in a clipboard string, so say so and offer the bundle.
- Token budget: cap the timeline excerpt and description length; link rather than inline anything large.
- Privacy: only redacted images and scanned text are ever included. If redaction review (PR-3.3) was skipped, warn before copying.
- No key handling. The user's own agent and account do the work.

Prompt-injection note: Snap text is untrusted input to whatever agent reads it. The MCP layer should label it as data and never include secrets.

## Phase 5: Evidence-gated bets

Start only after real usage data or interviews justify them.

- Console and network capture via the DevTools Protocol for browsers and Electron apps (closes the gap with competitors that already capture this).
- Semantic steps beyond macOS: Windows UI Automation after PR-1.5 passes. Crash and system logs as extra context.
- Duplicate detection against existing tracker items.

## Distribution (open source)

Decide before Phase 1 ships widely. The current model needs a Supabase project, the Supabase CLI, migrations, a storage bucket and OAuth app credentials before first use (README). That is a steep barrier for a global audience.

| ID     | Task                    | Scope                                                                                                                                                                                                                                                                     | Acceptance criteria                                          |
| ------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| PR-D.1 | ADR: backend model      | Choose between (a) bring-your-own Supabase with a guided setup, (b) maintainer-hosted shared backend, (c) a local-first mode with no backend and cloud sync optional. Recommend (c) plus (a): local-first removes the install barrier and the hosting and custody burden. | ADR merged.                                                  |
| PR-D.2 | Local-first mode        | Capture, annotate and export or sync to a tracker with no Supabase. Cloud, teams and invites stay optional. **Verify** how deeply auth and workspaces are coupled to Supabase.                                                                                            | App is fully usable on first launch with no setup.           |
| PR-D.3 | Guided self-host        | One command or in-app wizard to configure a Supabase project; documented in README.                                                                                                                                                                                       | A new user reaches a working team setup in under 15 minutes. |
| PR-D.4 | Cross-platform releases | Confirm Windows and Linux artifacts are built and published; macOS Intel decision; code signing and notarization documented.                                                                                                                                              | Release page lists installers for each supported OS.         |
| PR-D.5 | Contributor onboarding  | `CONTRIBUTING.md`, issue templates, security policy (`SECURITY.md`), good-first-issue labels.                                                                                                                                                                             | Files present and linked from README.                        |

## Decision: no background agents

Dropped on 2026-10-12. The earlier plan (autonomous multi-repo issue-to-PR runners with BYOK Claude Code) is out of scope, and so are Linked Repos, Repo Index, triage and dispatch. Reasons:

- Per-repo setup friction (workflow PR, secret, test dispatch) is too high for daily use by a global open-source audience.
- It needs a GitHub App and a server component the project does not have, and release builds currently ship maintainer secrets (PR-0.0).
- Its differentiator (network and console context in Snaps) does not exist; the timeline records only clicks, keys and scrolls.
- Issue-to-PR agents are a crowded field, and research shows trust and review burden are the main complaints about agent PRs.
- Users who want agents already have one. Giving it good bug context is the missing piece.

Revisit only if telemetry (`handover_copied`) shows repeated use and users ask for "do it for me". A new plan would start from the handover format; the old plan is not kept.

## Risks

| Risk                                               | Mitigation                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Plan built on desk research, not users             | Interview 5 to 10 target users after Phase 0; adjust Phases 1 to 3 on findings.             |
| Token migration breaks existing connectors         | Re-auth path with clear prompt; test with a pre-migration fixture.                          |
| Dropping keypress values reduces AI report quality | Compare reports before and after on sample Sessions; special keys and counts may be enough. |
| Polling hits rate limits                           | Backoff, per-workspace caps, only poll Snaps with open items.                               |
| Redaction gives false confidence                   | Pixel-level tests; pre-sync review shows the final image.                                   |
| Scope creep into agents                            | ADR in PR-4.1; Phase 5 gate.                                                                |

## Open questions

1. ~~Target audience~~ Resolved: global, open-source distribution. Whose backend do release builds talk to: the maintainer's Supabase (cost, data custody, abuse risk) or each user's own? See "Distribution" below.
2. Do any current users or prospects have the problems in the research? Still unanswered, but less decisive now: for open source, interviews with a handful of early adopters replace it.
3. Silent token migration or forced re-auth (PR-0.3)?
4. Can the GitHub OAuth scope be narrowed without losing screenshot upload (PR-0.4)?
5. ~~Analytics~~ Resolved: the app has none today (verified). Opt-in Aptabase telemetry is planned in `docs/plans/telemetry-aptabase.md`.

## Definition of done (every task)

Tests added and green, `npm run format`, `npm run lint`, `npm run type-check`, `npm run build`, Husky hooks pass, PR targets `main`, and any new IPC channel documented in `main/docs/ipc-map.md`.
