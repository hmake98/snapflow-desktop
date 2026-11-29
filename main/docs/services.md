# Service inventory — `main/services/`

One line per service. Line counts as of last index update. **Use this to pick a target before reading.** Do not `grep -r main/services/`.

| Service file | Lines | Class / singleton | Responsibility |
| ------------------------ | ----- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------- |
| `ai.ts` | 653 | `AiService` / `aiService` | In-app AI provider routing (Anthropic, OpenAI, Groq, Gemini). API-key storage, active-provider selection, snap-description and bug-report generation. |
| `auth.ts` | 515 | `AuthService` / `authService` | Supabase Auth: email/password + GitHub OAuth login, password reset, session lifecycle. `getSession` is async. Session expiry monitor. No Google sign-in wired up despite CSP/deep-link leftovers — verify before relying on it. |
| `capture.ts` | 584 | `CaptureService` extends `EventEmitter` | Screenshots (full screen, all screens, specific screen, active window, selected region). macOS permission handling. |
| `capture-overlays.ts` | 194 | `CaptureOverlayService` / `captureOverlayService` | Full-screen overlay windows for area and window picking; Escape-to-cancel. |
| `clipboard.ts` | 132 | `ClipboardService` / `clipboardService` | Paste-as-bug snap creation from clipboard images. |
| `connectors.ts` | 1280 | `ConnectorService` / `connectorService` | CRUD for GitHub + Zoho connector configs per workspace. Token storage. Tracker record create, update, and removal. |
| `debug-collector/` (dir) | — | — | Session capture for bug reports: timeline, snapshots, screenshots. See `collector:*` IPC channels. |
| `github.ts` | 248 | `GitHubService` / `githubService` | GitHub OAuth flow, repo/user fetch, token exchange. |
| `issues.ts` | 368 | `SnapService` / `snapService` + legacy `IssueService` / `issueService` | Snap (formerly Issue) CRUD via `electron-store` (store name `snapflow-snaps`, file `snapflow-snaps.json`). |
| `onboarding.ts` | 146 | `OnboardingService` / `onboardingService` | Persistent onboarding progress (`onboarding_progress` table). Steps 1, 3, 4. |
| `pending-session.ts` | 80 | `PendingSessionStore` / `pendingSessionStore` | Keeps a finished capture session awaiting review on disk until it is saved or discarded. |
| `settings.ts` | 76 | (named exports) | App-level settings (default capture screen, home view mode, sort, type filter, auto-sync). |
| `shortcuts.ts` | 71 | `ShortcutService` / `shortcutService` | Global shortcut accelerators (`SHORTCUTS`) and when each is registered. |
| `snap-deletion.ts` | 29 | `SnapDeletionService` / `snapDeletionService` | Deletes a snap from SnapFlow only (local, then cloud) and returns its tracker links and cloud cleanup warnings. |
| `sync.ts` | 1109 | `SyncService` / `syncService` | Cloud sync: snap upload/download, sync history, workspace-aware. Debounced; respects offline queue. |
| `tenant.ts` | 297 | `TenantService` / `tenantService` | Tenant (organization) CRUD. `getTenantByOwner`. |
| `tracker-sync.ts` | 123 | `TrackerSyncService` / `trackerSyncService` | Orders tracker writes per snap, records tracker fingerprints, builds sync result messages. |
| `updater.ts` | 544 | `UpdaterService` / `updaterService` | Auto-update via `electron-updater`. Manual check, download, install. |
| `workspace.ts` | 704 | `WorkspaceService` / `workspaceService` | Workspaces + members + invites + `pending_invites`. `inviteByEmail` (admin API + OTP fallback). |
| `zoho.ts` | 604 | `ZohoService` / `zohoService` | Zoho Projects OAuth, portals, projects, bug API. |

## Picking the right service

| If your task touches...                           | Open...                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Taking a screenshot of anything                   | `capture.ts`                                                                                      |
| Area / window picker overlays                     | `capture-overlays.ts`                                                                             |
| Global keyboard shortcuts                         | `shortcuts.ts`                                                                                    |
| Saving / loading snaps locally                    | `issues.ts`                                                                                       |
| Pushing snaps to cloud                            | `sync.ts`                                                                                         |
| Pushing to GitHub or Zoho                         | `connectors.ts` (config + record writes), `zoho.ts` (Zoho API), `tracker-sync.ts` (orchestration) |
| Deleting a snap                                   | `snap-deletion.ts`                                                                                |
| Login / signup / session                          | `auth.ts`                                                                                         |
| Org / workspace creation                          | `tenant.ts` + `workspace.ts`                                                                      |
| Sending or accepting an invite                    | `workspace.ts` (`pending_invites` table)                                                          |
| Onboarding step state                             | `onboarding.ts`                                                                                   |
| AI provider config or snap-description generation | `ai.ts`                                                                                           |
| Bug-report session capture (collector)            | `debug-collector/`                                                                                |
| Auto-update behavior                              | `updater.ts`                                                                                      |

## Files exceeding 1000 lines

`connectors.ts`, `sync.ts`. If you read one whole, you have spent ~14k tokens — confirm you actually need that before doing so. Most tasks need a method or two; read by line range.

## `main/utils/` and `main/helpers/`

Not services (no IPC-facing business logic), but load-bearing infrastructure other services depend on:

| File                        | Responsibility                                                                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `utils/supabase.ts`         | `getSupabase()` / `getSupabaseAdmin()`. electron-store as Supabase's custom storage adapter.                                                                                                                                          |
| `utils/session.ts`          | Main-process session manager: restores the stored session on startup, using the cached user when the network is down or slow.                                                                                                         |
| `utils/callback-server.ts`  | `CallbackServer` — localhost server (port 3000) for GitHub/Zoho connector sign-in redirects; reports a port clash.                                                                                                                    |
| `utils/storage.ts`          | `StorageManager` — filesystem reads/writes for snap metadata and files. `isLibraryFile` gates reads of caller-supplied paths.                                                                                                         |
| `utils/file-access.ts`      | Library files as data URLs (`file:read-image`) and `snapflow://` file URL resolution.                                                                                                                                                 |
| `utils/external-links.ts`   | `openWebLink` (https only) and `restrictWindowLinks`, applied to every window's contents.                                                                                                                                             |
| `utils/capture-geometry.ts` | Matches a display to its `desktopCapturer` source; maps an overlay selection to a crop rectangle.                                                                                                                                     |
| `utils/pending-capture.ts`  | `PendingCapture` — hands each new screenshot to the editor.                                                                                                                                                                           |
| `utils/secure-config.ts`    | `safeStorage`-encrypted storage for the app's own bundled bootstrap secrets (Supabase/GitHub/Zoho client credentials) — not per-user data. See `main/CLAUDE.md` § AI provider config for how this differs from user-entered API keys. |
| `utils/secret-box.ts`       | `encryptSecret` / `decryptSecret` — `safeStorage` encryption (AES-256-GCM fallback on Linux without a keyring), shared by `secure-config.ts` and the AI key store in `ai.ts`.                                                         |
| `utils/id-generator.ts`     | Generates snap/issue IDs (date-based, not UUID).                                                                                                                                                                                      |
| `helpers/create-window.ts`  | `BrowserWindow` factory for the main window (persists window state) — re-exported via `helpers/index.ts`.                                                                                                                             |

There is no `tray-icon-manager.ts` — tray menu logic lives inline in `main/main.ts` (`updateTrayMenu()`).
