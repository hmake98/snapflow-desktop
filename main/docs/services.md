# Service inventory — `main/services/`

One line per service. Line counts as of last index update. **Use this to pick a target before reading.** Do not `grep -r main/services/`.

| Service file | Lines | Class / singleton | Responsibility |
| ------------------------ | ----- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------- |
| `account.ts` | 441 | `AccountService` / `accountService` | Sign-in with an Appwrite account (ADR-0009): sign-up with an emailed link, email and password, GitHub, password reset, sign-out, and the links that come back to localhost. Status `off` without an Appwrite project. |
| `capture.ts` | 597 | `CaptureService` extends `EventEmitter` | Screenshots (full screen, all screens, specific screen, active window, selected region). macOS permission handling. |
| `capture-overlays.ts` | 194 | `CaptureOverlayService` / `captureOverlayService` | Full-screen overlay windows for area and window picking; Escape-to-cancel. |
| `clipboard.ts` | 160 | `ClipboardService` / `clipboardService` | Paste-as-bug snap creation from clipboard images. |
| `connectors.ts` | 1213 | `ConnectorService` / `connectorService` | CRUD for GitHub + Zoho connector configs per workspace, kept on the computer; tokens kept apart, encrypted (`withoutSecrets` strips them for the renderer). Tracker record create, update, and removal; images go into the tracker itself. |
| `capture-context/` (dir) | — | `CaptureContextService` / `captureContextService` | Each new Snap's `context.json` (tier 1, `docs/specs/02-capture-context.md`): environment and displays with scale, the front window, or for a window capture the chosen one, and its bounds (macOS window list; window titles only elsewhere), annotations as data, session steps without typed text, the "What should happen instead?" note. `collectors.ts` gives each collector 500 ms and skips it on failure; `redaction.ts` replaces tokens, keys, authorization values, emails and card-like numbers before anything is written, and counts them. |
| `agents/` (dir) | — | `CliClaudeRuntime` / `claudeRuntime`, `AgentService` / `agentService` | Agents on the user's installed Claude Code, switched off with `SNAPFLOW_AGENTS=0` (`agent-settings.ts`). `claude-runtime.ts`: find `claude` (chosen program, install folders, then the login shell), check version and sign-in (`claude auth status`, reading only `loggedIn` and `authMethod`), spawn a stage in print mode with a filtered environment, cancel it with its process group. `claude-stream.ts`: read stream-json and turn how a run ended (signed out, usage limit, cancelled, crashed, …) into a plain message. `agent-service.ts`: what `agent:*` calls. `analysis-service.ts`: analyses a Snap or Session (`agent:analyze`) on `haiku` with only `Read`, `--restricted` and no saved transcript, in a new temporary folder holding copies of its library images (at most 12 Session frames, `analysis-input.ts`) and `snap.json` with its text and context as data (title, description and old timeline text redacted first; at most 100 steps); the prompt is fixed text. Validates the answer again (`analysis-schema.ts`), retries a wrong shape once, stops after 5 minutes, links each cited ref to the Snap or marks it not found, and lists what was not captured. A run is stopped when its Snap is deleted or the app quits. Results kept per Snap in `analysis-store.ts` (`snapflow-analyses`), removed with the Snap. |
| `code-sources/` (dir) | — | `CodeSourceService` / `codeSourceService` | The code attached to a Workspace, switched off with `SNAPFLOW_AGENTS=0` (`agents/agent-settings.ts`). Folders only today. Reads the user's folder, never writes to it, and runs nothing from it. `folder-rules.ts`: the resolved real path, refusing the home folder, a drive root and SnapFlow's own folders. `git-info.ts`: repository, default branch and GitHub remote, read from git's files without running `git`. `detect.ts`: language, package manager and commands from manifests, lockfiles and a Makefile; which guides exist. `read-text.ts`: size-limited reads that do not follow a link out of the folder being read (Node detection also reads the repository top). `index.ts`: records, setup steps with progress, and refresh that keeps the user's edits. |
| `debug-collector/` (dir) | — | — | Session capture for bug reports: timeline, snapshots, screenshots. See `collector:*` IPC channels. |
| `github.ts` | 242 | `GitHubService` / `githubService` | GitHub device-flow sign-in (public client ID only), repo/user fetch. |
| `issues.ts` | 360 | `SnapService` / `snapService` + legacy `IssueService` / `issueService` | Snap (formerly Issue) CRUD via `electron-store` (store name `snapflow-snaps`, file `snapflow-snaps.json`). Writes a new Snap's `context.json` and records it as `contextPath`; a failed write still saves the Snap. |
| `onboarding.ts` | 38 | `OnboardingService` / `onboardingService` | Onboarding progress kept on the computer. Steps 1, 3, 4. |
| `pending-session.ts` | 80 | `PendingSessionStore` / `pendingSessionStore` | Keeps a finished capture session awaiting review on disk until it is saved or discarded. |
| `profile.ts` | 130 | `ProfileService` / `profileService` | The local profile: created or loaded at startup, adopting earlier snaps on first launch; name, email, avatar, and the last linked account. |
| `settings.ts` | 76 | (named exports) | App-level settings (default capture screen, home view mode, sort, type filter, last active workspace). |
| `shortcuts.ts` | 71 | `ShortcutService` / `shortcutService` | Global shortcut accelerators (`SHORTCUTS`) and when each is registered. |
| `snap-deletion.ts` | 27 | `SnapDeletionService` / `snapDeletionService` | Deletes a snap from SnapFlow only, with its analyses, and returns its tracker links. |
| `tenant.ts` | 100 | `TenantService` / `tenantService` | Tenant (organization) records on the computer. `getTenantByOwner`. |
| `tracker-sync.ts` | 123 | `TrackerSyncService` / `trackerSyncService` | Orders tracker writes per snap, records tracker fingerprints, builds sync result messages. |
| `updater.ts` | 544 | `UpdaterService` / `updaterService` | Auto-update via `electron-updater`. Manual check, download, install. |
| `workspace.ts` | 169 | `WorkspaceService` / `workspaceService` | Workspaces on the computer, all owned by the local profile. No members or invites (ADR-0007). |
| `zoho.ts` | 644 | `ZohoService` / `zohoService` | Zoho Projects OAuth with the user's own app details, portals, projects, bug API, screenshot attachment. |

## Picking the right service

| If your task touches...                | Open...                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Taking a screenshot of anything        | `capture.ts`                                                                                      |
| Area / window picker overlays          | `capture-overlays.ts`                                                                             |
| Global keyboard shortcuts              | `shortcuts.ts`                                                                                    |
| Saving / loading snaps locally         | `issues.ts`                                                                                       |
| What a Snap records about its capture  | `capture-context/`                                                                                |
| Pushing to GitHub or Zoho              | `connectors.ts` (config + record writes), `zoho.ts` (Zoho API), `tracker-sync.ts` (orchestration) |
| Deleting a snap                        | `snap-deletion.ts`                                                                                |
| Signing in, out and up                 | `account.ts`                                                                                      |
| Local profile                          | `profile.ts`                                                                                      |
| Org / workspace creation               | `tenant.ts` + `workspace.ts`                                                                      |
| Onboarding step state                  | `onboarding.ts`                                                                                   |
| Bug-report session capture (collector) | `debug-collector/`                                                                                |
| Auto-update behavior                   | `updater.ts`                                                                                      |
| Running the user's Claude Code         | `agents/claude-runtime.ts`, `agents/claude-stream.ts`                                             |
| Analysing a Snap                       | `agents/analysis-service.ts`, `agents/analysis-input.ts`, `agents/analysis-schema.ts`             |

## Files exceeding 1000 lines

`connectors.ts`. If you read it whole, you have spent ~14k tokens — confirm you actually need that before doing so. Most tasks need a method or two; read by line range.

## `main/utils/` and `main/helpers/`

Not services (no IPC-facing business logic), but load-bearing infrastructure other services depend on. Stored records go through `main/data/`: the storage interfaces (`stores.ts`), their electron-store implementation (`local-stores.ts`), the encrypted connector tokens and Zoho app details (`tracker-apps.ts`), the account server interface with its Appwrite implementation (`account-server.ts`), the encrypted account session (`account-session.ts`), the first-launch adoption of earlier snaps (`adopt-local-data.ts`), the startup deletion of AI provider keys saved by earlier versions (`remove-ai-keys.ts`), and the startup re-encryption (or deletion) of credentials stored without secure storage (`upgrade-credentials.ts`).

| File                         | Responsibility                                                                                                                                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `utils/callback-server.ts`   | `CallbackServer` — localhost server (port 3000) for the Zoho connector sign-in redirect and account links; reports a port clash. The GitHub connector uses the device flow and needs no redirect.                             |
| `utils/account-callbacks.ts` | Routes `/auth/account/*` links to `accountService.handleCallback`.                                                                                                                                                            |
| `utils/storage.ts`           | `StorageManager` — filesystem reads/writes for snap metadata and files. `isLibraryFile` gates reads of caller-supplied paths.                                                                                                 |
| `utils/file-access.ts`       | Library files as data URLs (`file:read-image`) and `snapflow://` file URL resolution.                                                                                                                                         |
| `utils/external-links.ts`    | `openWebLink` (https only) and `restrictWindowLinks`, applied to every window's contents.                                                                                                                                     |
| `utils/capture-geometry.ts`  | Matches a display to its `desktopCapturer` source; maps an overlay selection to a crop rectangle.                                                                                                                             |
| `utils/pending-capture.ts`   | `PendingCapture` — hands each new screenshot to the editor and returns its ID (`deliverCapture` in `main.ts` notes the capture's context under it).                                                                           |
| `utils/dev-env.ts`           | Development runs read `GITHUB_CLIENT_ID`, `SNAPFLOW_AGENTS`, `APPWRITE_ENDPOINT` and `APPWRITE_PROJECT_ID` from the project `.env`; `githubClientId()` and `appwriteConfig()` fall back to the values embedded at build time. |
| `utils/secret-box.ts`        | `encryptSecret` / `decryptSecret` — `safeStorage` encryption, used by the connector token store and the account session. Without secure storage nothing is saved and the user gets `SECURE_STORAGE_UNAVAILABLE`.              |
| `utils/log-redaction.ts`     | Removes credentials from everything logged (request errors carry the Authorization header) and, at startup, from existing log files.                                                                                          |
| `utils/id-generator.ts`      | Generates snap/issue IDs (date-based, not UUID).                                                                                                                                                                              |
| `helpers/create-window.ts`   | `BrowserWindow` factory for the main window (persists window state) — re-exported via `helpers/index.ts`.                                                                                                                     |

There is no `tray-icon-manager.ts` — tray menu logic lives inline in `main/main.ts` (`updateTrayMenu()`).
