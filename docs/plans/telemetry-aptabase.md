# Plan: Opt-in usage analytics with Aptabase

## Status

Draft. Nothing built. Related: `docs/plans/pain-point-resolution.md` (resolves its open question 5), `docs/research/user-pain-points.md`.

Facts about Aptabase below come from its public docs and README via Context7, not from running it. Items marked **verify** must be checked before implementation.

## Why

SnapFlow is distributed as open source to a global audience. We cannot tell whether anyone uses it, where setup fails, or which features matter. GitHub release download counts give reach only. We need a small amount of usage data, collected in a way an open-source community will accept.

## Goals

- Answer: how many installs are active, on which OS and version, and where do new users drop off (launch, onboarding, first capture, first sync).
- Show which features are used: capture types, annotation, AI review, sync targets, handover copy.
- Count errors by category.
- Do all of it opt-in, anonymous, content-free, and transparent.

## Non-goals

- Per-user or per-workspace tracking, identity, or behavioural profiles.
- Session replay, screenshots or any Snap content.
- Crash dumps and stack traces (separate decision, same consent rules; see "Later").
- Marketing attribution.

## Why Aptabase

- Open source and built for desktop, mobile and web apps, with an Electron SDK.
- Privacy model: no persistent device identifiers. The only identifier is a session ID. The server schema accepts event name, timestamp, session ID, system properties and free-form props.
- System properties sent by the SDK: OS name and version, locale, app version, build number, engine name and version, SDK version, device model, debug flag.
- Licensing: server is AGPLv3, SDKs are MIT. We use the SDK or the public HTTP protocol, and do not modify or redistribute the server, so AGPL source-sharing obligations should not apply to us. **Verify** with the current LICENSE files. If we ever fork the server, AGPL applies.
- Two hosting options: managed cloud (region chosen via app key, EU or US) or self-hosted (free, needs ops work and updates).

Alternatives considered (PostHog, Countly, Umami, Matomo) are summarised in the conversation that led to this plan; Aptabase was chosen for desktop fit and the weakest identity model.

## Decisions

| #   | Decision                   | Recommendation                                                                                                                                    | Reason                                                                                                                                                                                                                                                                           |
| --- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Hosting                    | Managed cloud first, EU region. Revisit self-hosting if volume or trust requires it.                                                              | Zero ops for a solo maintainer. The data is low-sensitivity by design.                                                                                                                                                                                                           |
| D2  | Integration                | Thin first-party client over Aptabase's documented HTTP API, not the Electron SDK. **Verify** the SDK's host and consent options before deciding. | The protocol is one `POST` with an `App-Key` header. A small module gives us an enforced allowlist, a consent gate, a kill switch and a configurable host, with no extra dependency and no SDK defaults we did not choose. If the SDK already supports all of that, use the SDK. |
| D3  | Consent                    | Opt-in, off by default, first-run prompt, settings toggle.                                                                                        | Open-source norm. Smaller but more trusted numbers.                                                                                                                                                                                                                              |
| D4  | Where events are sent from | Main process only. The renderer asks via IPC.                                                                                                     | Keeps the allowlist and consent check in one place, and respects the two-process rule in `CLAUDE.md`.                                                                                                                                                                            |
| D5  | App key in the binary      | Allowed.                                                                                                                                          | It is a write-only ingestion key, unlike the service-role key and OAuth secrets removed in PR-0.0. Anyone can send fake events with it; accept that, and treat counts as approximate.                                                                                            |

## Design

### Module

`main/services/telemetry.ts`, a singleton like the other services (pattern in `main/CLAUDE.md`).

- `init()` called at startup; reads consent; does nothing if telemetry is disabled.
- `track(event, props?)`: validates the event name against the allowlist and every prop against its declared type and allowed values; drops anything else and logs a debug line, never user content.
- Sends asynchronously, never blocks the UI, swallows and logs failures, no retry storm. A short in-memory queue with a cap; no disk queue.
- Session ID generated in memory per launch; never persisted.

IPC: a single channel, `telemetry:track-event`, accepting only allowlisted names (same `{ success, data?, error? }` shape as other handlers). Plus `telemetry:get-status` and `telemetry:set-consent` for the settings UI. **Verify** the channel naming convention in `main/CLAUDE.md` and `main/docs/ipc-map.md`.

### Consent and controls

- Consent stored locally via the existing settings store (`main/services/settings.ts`, **verify**). Never synced to Supabase.
- States: `unset` (nothing sent, prompt on first run), `granted`, `denied`.
- Hard overrides, checked first: `DO_NOT_TRACK=1` and `SNAPFLOW_TELEMETRY=0` disable it regardless of stored consent. Development builds and `isDebug` are disabled by default.
- Endpoint and app key come from config, so forks and self-hosters can disable or redirect without patching code.
- Settings page: toggle, plain-language explanation, link to `TELEMETRY.md`, and a "view recent events" list showing exactly what was sent this session.

### Event catalogue (v1)

All properties are enums or coarse buckets. No free text, no IDs, no paths, no URLs.

| Event                               | Properties                                                | Answers                             |
| ----------------------------------- | --------------------------------------------------------- | ----------------------------------- |
| `app_started`                       | none (OS, version, locale come from system props)         | Active installs, version and OS mix |
| `onboarding_step`                   | `step`: enum of step names                                | Where setup drops off               |
| `onboarding_completed`              | none                                                      | Setup success                       |
| `capture_created`                   | `type`: fullscreen, area, window                          | Feature use                         |
| `session_started` / `session_ended` | `duration_bucket`, `event_count_bucket`                   | Session feature use                 |
| `annotation_used`                   | `tool`: enum                                              | Editor use                          |
| `ai_review_run`                     | `provider`: enum, `success`: bool                         | AI feature use and failure rate     |
| `sync_attempted`                    | `target`: github, zoho, cloud; `success`: bool            | Sync use and reliability            |
| `error_occurred`                    | `category`: enum (capture, sync, ai, auth, update, other) | Health, by category only            |
| `update_installed`                  | `from_version`, `to_version`                              | Update success                      |
| `handover_copied`                   | `target`: chat, bundle (added when Phase 4 ships)         | Agent handoff use                   |
| `redaction_used`                    | none (added when Phase 3 ships)                           | Privacy tool use                    |

Counts and durations are bucketed (for example 0, 1 to 5, 6 to 20, 21 or more) to reduce fingerprinting.

### What is never sent

Snap titles, descriptions, annotations, screenshots, window titles, URLs, repo or project names, emails, workspace or organisation identifiers, tokens, file paths, error messages or stack traces (category only).

### Known limits

- Opt-in undercounts. Treat numbers as a floor; compare against GitHub release download counts per OS.
- We cannot count users who decline without sending something before consent, which we will not do.
- Fake events are possible with a public app key. Fine for trend-level questions.

## Tasks

| ID   | Task                          | Scope                                                                                                                                                                                      | Acceptance criteria                                                                                                              |
| ---- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| TL-1 | ADR: telemetry                | Record D1 to D5, the event allowlist principle, and the never-sent list.                                                                                                                   | ADR merged in `docs/adr/`.                                                                                                       |
| TL-2 | Verify Aptabase facts         | Check current Electron SDK (name, maintenance, host and consent options), AGPL scope, managed-cloud terms and region, rate limits.                                                         | Notes appended to this plan; D2 finalised.                                                                                       |
| TL-3 | Telemetry service             | `main/services/telemetry.ts` with allowlist validation, consent gate, overrides, bucketing helpers, async send, queue cap. Needs PR-0.1 (test framework).                                  | Unit tests: unknown event dropped, bad prop dropped, no send when consent is unset or denied, overrides win, failures swallowed. |
| TL-4 | IPC and preload               | `telemetry:track-event`, `telemetry:get-status`, `telemetry:set-consent`; preload exposure; update `main/docs/ipc-map.md`.                                                                 | Renderer can only reach allowlisted events; shape matches other handlers.                                                        |
| TL-5 | Consent UI                    | First-run prompt after onboarding intro, settings toggle, "view recent events" panel.                                                                                                      | Nothing sent before an explicit choice; choice persists; panel matches what was actually sent.                                   |
| TL-6 | Instrument v1 events          | Add calls at the capture, session, annotation, AI, sync, update and onboarding points.                                                                                                     | Each event in the catalogue fires once in the expected flow; tests or a manual checklist per event.                              |
| TL-7 | `TELEMETRY.md` and README     | List every event, property and allowed value; what is never sent; how to disable; how to point at another host. Add a CI check that the doc matches the allowlist (generated or compared). | Doc matches code; linked from README and Settings.                                                                               |
| TL-8 | Dashboards and review cadence | Define the first dashboard: active installs, onboarding funnel, feature use, errors by category. Decide who reviews and how often.                                                         | Dashboard exists; a short note of what decisions it should inform.                                                               |
| TL-9 | Privacy review                | Walk the payloads against the never-sent list; confirm system props (device model, locale, OS version) are acceptable and documented.                                                      | Sign-off recorded in the ADR.                                                                                                    |

Order: TL-1, TL-2, then TL-3 and TL-4, then TL-5, TL-6, TL-7 together before the first release that includes telemetry. TL-8 and TL-9 before announcing it.

## Risks

| Risk                                                  | Mitigation                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Community distrust of telemetry in an open-source app | Opt-in, off by default, public allowlist, in-app event viewer, `TELEMETRY.md`, easy global kill switch.             |
| Accidental leakage of content via a prop              | Allowlist with typed enums only; no free-text props; tests that reject unknown values; code review rule.            |
| Fake or inflated events                               | Accept; use trends and cross-check against download counts.                                                         |
| Aptabase service change or outage                     | Failures are swallowed; module is isolated so the backend can be swapped; host is configurable.                     |
| Low opt-in rate                                       | Short, honest prompt; show the value of sharing; do not nag.                                                        |
| AGPL misunderstanding if the server is ever forked    | Use managed cloud or unmodified self-host; revisit if we modify it.                                                 |
| Consent state lost or ignored after updates           | Store under a versioned key; re-prompt only when the event catalogue gains new data types, not for new enum values. |

## Open questions

1. Managed cloud (EU region) or self-hosted from the start? Recommendation above is managed.
2. SDK or thin client (D2), pending TL-2.
3. Do we also want crash reports? If yes, decide on a tool (Electron `crashReporter` or a self-hosted collector) under the same consent rules, as a separate plan.
4. Who owns the dashboard and the review cadence for an open-source project?
5. Should the first-run prompt appear before or after onboarding? Recommend after the user has seen value, but before the first sync.

## Later

- Crash and error reporting under the same consent.
- Aggregated public stats page (downloads, active installs) to build trust.
- Per-event retention and deletion policy if self-hosted.
