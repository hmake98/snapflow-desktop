# SnapFlow Desktop

Screenshot/session capture tool with multi-tenant workspaces, syncing captured work out to GitHub Issues and Zoho Projects.

This is the single glossary for the repo — domain vocabulary and the codebase vocabulary needed to avoid wrong-file edits both live here. Decisions that shaped this vocabulary are recorded in `docs/adr/`.

Hierarchy: `Users → Tenants → Workspaces → Snaps`. Every Snap and Connector is scoped to a `workspace_id`; application code (`main/services/*.ts`) filters by it. These records are kept on the computer (`main/data/`, ADR-0007); only sign-in uses a server (ADR-0009).

## Language

### Identity & Access

**Account**:
The person's sign-in identity on the Appwrite project (ADR-0009): email with a password, or GitHub. It says who is using the app and holds no Snaps, Workspaces or Connectors. Only exists in builds with an Appwrite project set. An account is _verified_ once the link sent to its email has been used, or GitHub vouches for the address.
_Avoid_: User (the person; see Profile for the local record), Tenant

**Profile**:
The local record of the person using this computer (`main/services/profile.ts`). Its ID names the snap folder and owns the local data. It notes the last linked Account but never takes its ID, so signing in or out moves no Snap.
_Avoid_: Account

**Tenant**:
An organization, owned by exactly one User. Top of the hierarchy — holds one or more Workspaces.
_Avoid_: Organization, Account

**Workspace**:
A project space within a Tenant. All Snaps and Connectors are scoped to a Workspace, not a Tenant directly.
_Avoid_: Project, Team

**Workspace Member**:
A User attached to a Workspace with a Role. With no team backend there are no members: the local profile owns every Workspace (ADR-0007).
_Avoid_: User (when the Workspace-scoped relationship, not the account, is what's meant)

**Role**:
A Workspace-scoped permission level for a member: `owner` (created it, full control), `admin` (manage settings/members), or `member` (create/view/capture Snaps only). Legacy roles (`pm`, `qa`, `dev`, `client`) were collapsed into `member` — see ADR-0003.
_Avoid_: pm, qa, dev, client (legacy — do not reintroduce)

**Pending Invite**:
A record of an outstanding invitation — email + Workspace + Role — not yet accepted. Multiple Pending Invites can exist at once for the same email, tracked and chained one at a time on accept. Removed with the server (ADR-0007); see ADR-0004 for when a team backend brings it back.
_Avoid_: Invitation, bare "Invite" as a noun (reserve "invite" for the act of sending one)

**Active Workspace**:
The Workspace currently selected in the renderer. Stored in Zustand (`activeWorkspace`); most renderer queries scope to it.

**Onboarding Step**:
Where a new User is in setup, kept on the computer (`onboardingService`). Steps: 1 = tenant, 3 = workspace, 4 = connectors. Step 2 (invite) was removed — see ADR-0005.

### Capture & Sync

**Snap**:
A single captured unit of work belonging to a Workspace, typed as `screenshot` or `session`. Local electron-store: `snapflow-snaps.json`.
_Avoid_: Issue (legacy alias kept for backwards compatibility only — still appears in IPC channel names like `issue:list`/`issue:update` and the legacy `IssueService` class; don't "fix" those without coordinating, renderer code is bound to them)

**Session** (capture):
A Snap (`type: "session"`) that captures a sequence of screenshots plus timeline events over a span of time, rather than a single screenshot. Snaps created before this type distinction existed are recognized by the presence of `sessionData` instead.
_Avoid_: Recording (the screen-recording feature was removed (2026-09); a Session is a screenshot sequence, not a video)

**Session** (auth):
Being signed in to an Account, kept encrypted on the computer (`main/data/account-session.ts`) so the app opens signed in, also offline (ADR-0009). Uses the `account:*` channels; `session:is-initialized` only reports that the local profile is ready. Unrelated to Session (capture) above.

**Capture**:
Verb: taking a screenshot. Noun: the resulting image.

**Capture Context**:
What a Snap recorded about the moment it was taken, saved as `context.json` beside the Snap's `meta.json` and linked from the Snap as `contextPath` (`main/services/capture-context/`, `docs/specs/02-capture-context.md`). Versioned by `schemaVersion`; Snaps saved before it existed have none and stay valid. Text in it is redacted before it is written, and typed text is never recorded. An empty list means "not captured", not "nothing happened".
_Avoid_: metadata (that is `meta.json`, the Snap record itself)

**Collector**:
The debug-collector subsystem (`main/services/debug-collector/`). Captures session timelines — events, snapshots, screenshots — for bug reports. See `collector:*` IPC channels.

**Overlay**:
A frameless `BrowserWindow` used for area selection, window picking, or the session HUD.

**Connector**:
A per-Workspace configured link to an external tracker (GitHub or Zoho Projects) that Snaps can be synced to. Kept on the computer; its tokens are stored apart, encrypted.
_Avoid_: Integration

**Sync**:
The act of pushing a Snap to an external tracker via a Connector, recorded on the Snap (`syncedTo`). Offline-aware via the Zustand `syncQueue`. There is no cloud sync.
_Avoid_: Push, Export

### Agents

Specified in `docs/specs/`, decided in ADR-0008. Off unless `SNAPFLOW_AGENTS=1`; a public release must not turn them on until Anthropic confirms the use of a subscription in writing.

**Claude Code**:
The user's own installed, unmodified `claude` CLI, run by the main process (`main/services/agents/claude-runtime.ts`). SnapFlow never reads or stores its sign-in; it only asks whether it is signed in (`claude auth status`).
_Avoid_: the agent, the model (Claude Code runs a model; it is not one)

**Claude Code status**:
Whether Claude Code can be used now: `ready`, `missing`, `too-old`, `signed-out` or `unavailable`, each with a plain message and the one step that fixes it. Shown in Settings → General.

**Agent Run**:
The work on one Snap or one request, from triage to result.

**Stage**:
One step of an Agent Run, run as one Claude Code process in print mode. Its outcome is either done or a failure with a reason (`signed-out`, `usage-limit`, `cancelled`, …).

**Analysis**:
Claude Code's explanation of one Snap or Session: title, summary, observed and expected behaviour, steps, likely causes each citing evidence in the Snap (a frame, step, console entry, request or log), severity, what was not available and up to 3 questions (`main/services/agents/analysis-service.ts`, `docs/specs/03-analysis.md`). Started only by the user from a Snap; read-only, on the cheapest model, in a folder holding copies of the Snap's files, with its text redacted. It stops if the Snap is deleted or the app quits. Kept beside the Snap (`snapflow-analyses`), earlier ones too; it never changes the Snap's title, description or note. A cause whose evidence the Snap does not hold is shown as a guess.
_Avoid_: triage (a later Stage that sizes a fix), AI summary

**Task**:
A part of a large Agent Run, limited to one Code Source.

**Code Source**:
A GitHub repository or local folder attached to a Workspace (`main/services/code-sources/`, `docs/specs/01-code-sources.md`). Only folders can be added today. Not a Connector (a Connector is where Snaps sync to).
_Avoid_: project, linked repo

**Assistant**:
The chat the user talks to. It starts and reports Agent Runs; it does not edit code.

**Folder source**:
A Code Source that is the user's own folder. SnapFlow reads it and never writes to it; removing the source removes only SnapFlow's record.
_Avoid_: clone (that is SnapFlow's own copy of a GitHub repository)

**Setup** (Code Source):
Reading a Code Source to fill in its record: checking the folder and git, detecting language, package manager and commands, and reading its Guides. A refresh runs it again and keeps what the user edited. Unrelated to onboarding.

**Guides**:
The `CLAUDE.md`, `AGENTS.md` and README that a Code Source already has. Read, never created or changed.

**Delivery**:
How far agents may go with a Code Source: a draft pull request (git, a GitHub remote and a GitHub Connector in the Workspace), a branch and a patch file (git only), or analysis only (no git). Worked out when it is shown, so adding a Connector changes it.

## Common confusions

- **Snap vs Issue.** Same thing. Schema and most renderer code use `Snap`; IPC channel names still use `issue:`.
- **Session (auth) vs Session (capture/collector).** The auth session uses `account:*` channels; `session:*` channels belong to the capture/collector subsystem, except `session:is-initialized` (local profile ready).
- **GitHub sign-in vs GitHub connector.** Signing in with GitHub proves who the user is and gives no access to repositories. The Connector has its own device-flow sign-in or token.
- **Source vs Screen.** A "screen" is a physical display from `screen.getAllDisplays()`. A "source" is what `desktopCapturer.getSources()` returns — can be a screen **or** a window.
- **Code Source vs Connector.** A Code Source is code agents read; a Connector is a tracker Snaps sync to.
- **Tenant vs Workspace.** A tenant is an org; a workspace is a project inside the org. A user with multiple workspaces under one tenant is normal. A user with workspaces under multiple tenants is the multi-org case.
