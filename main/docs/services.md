# Service inventory — `main/services/`

One line per service. Line counts as of last index update. **Use this to pick a target before reading.** Do not `grep -r main/services/`.

| Service file | Lines | Class / singleton | Responsibility |
| ------------------------ | ----- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------- |
| `ai.ts` | 653 | `AiService` / `aiService` | In-app AI provider routing (Anthropic, OpenAI, Groq, Gemini). API-key storage, active-provider selection, snap-description and bug-report generation. |
| `capture.ts` | 584 | `CaptureService` extends `EventEmitter` | Screenshots (full screen, all screens, specific screen, active window, selected region). macOS permission handling. |
| `capture-overlays.ts` | 194 | `CaptureOverlayService` / `captureOverlayService` | Full-screen overlay windows for area and window picking; Escape-to-cancel. |
| `clipboard.ts` | 132 | `ClipboardService` / `clipboardService` | Paste-as-bug snap creation from clipboard images. |
| `connectors.ts` | 1213 | `ConnectorService` / `connectorService` | CRUD for GitHub + Zoho connector configs per workspace, kept on the computer; tokens kept apart, encrypted (`withoutSecrets` strips them for the renderer). Tracker record create, update, and removal; images go into the tracker itself. |
| `debug-collector/` (dir) | — | — | Session capture for bug reports: timeline, snapshots, screenshots. See `collector:*` IPC channels. |
| `github.ts` | 242 | `GitHubService` / `githubService` | GitHub device-flow sign-in (public client ID only), repo/user fetch. |
| `issues.ts` | 360 | `SnapService` / `snapService` + legacy `IssueService` / `issueService` | Snap (formerly Issue) CRUD via `electron-store` (store name `snapflow-snaps`, file `snapflow-snaps.json`). |
| `onboarding.ts` | 38 | `OnboardingService` / `onboardingService` | Onboarding progress kept on the computer. Steps 1, 3, 4. |
| `pending-session.ts` | 80 | `PendingSessionStore` / `pendingSessionStore` | Keeps a finished capture session awaiting review on disk until it is saved or discarded. |
| `profile.ts` | 130 | `ProfileService` / `profileService` | The local profile (no sign-in): created or loaded at startup, adopting earlier snaps on first launch; name, email, avatar. |
| `settings.ts` | 76 | (named exports) | App-level settings (default capture screen, home view mode, sort, type filter, last active workspace). |
| `shortcuts.ts` | 71 | `ShortcutService` / `shortcutService` | Global shortcut accelerators (`SHORTCUTS`) and when each is registered. |
| `snap-deletion.ts` | 23 | `SnapDeletionService` / `snapDeletionService` | Deletes a snap from SnapFlow only and returns its tracker links. |
| `tenant.ts` | 100 | `TenantService` / `tenantService` | Tenant (organization) records on the computer. `getTenantByOwner`. |
| `tracker-sync.ts` | 123 | `TrackerSyncService` / `trackerSyncService` | Orders tracker writes per snap, records tracker fingerprints, builds sync result messages. |
| `updater.ts` | 544 | `UpdaterService` / `updaterService` | Auto-update via `electron-updater`. Manual check, download, install. |
| `workspace.ts` | 169 | `WorkspaceService` / `workspaceService` | Workspaces on the computer, all owned by the local profile. No members or invites (ADR-0007). |
| `zoho.ts` | 644 | `ZohoService` / `zohoService` | Zoho Projects OAuth with the user's own app details, portals, projects, bug API, screenshot attachment. |

## Picking the right service

| If your task touches...                           | Open...                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Taking a screenshot of anything                   | `capture.ts`                                                                                      |
| Area / window picker overlays                     | `capture-overlays.ts`                                                                             |
| Global keyboard shortcuts                         | `shortcuts.ts`                                                                                    |
| Saving / loading snaps locally                    | `issues.ts`                                                                                       |
| Pushing to GitHub or Zoho                         | `connectors.ts` (config + record writes), `zoho.ts` (Zoho API), `tracker-sync.ts` (orchestration) |
| Deleting a snap                                   | `snap-deletion.ts`                                                                                |
| Local profile (no sign-in)                        | `profile.ts`                                                                                      |
| Org / workspace creation                          | `tenant.ts` + `workspace.ts`                                                                      |
| Onboarding step state                             | `onboarding.ts`                                                                                   |
| AI provider config or snap-description generation | `ai.ts`                                                                                           |
| Bug-report session capture (collector)            | `debug-collector/`                                                                                |
| Auto-update behavior                              | `updater.ts`                                                                                      |

## Files exceeding 1000 lines

`connectors.ts`. If you read it whole, you have spent ~14k tokens — confirm you actually need that before doing so. Most tasks need a method or two; read by line range.

## `main/utils/` and `main/helpers/`

Not services (no IPC-facing business logic), but load-bearing infrastructure other services depend on. Stored records go through `main/data/`: the storage interfaces (`stores.ts`), their electron-store implementation (`local-stores.ts`), the encrypted connector tokens and Zoho app details (`tracker-apps.ts`), and the first-launch adoption of earlier snaps (`adopt-local-data.ts`).

| File                        | Responsibility                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `utils/callback-server.ts`  | `CallbackServer` — localhost server (port 3000) for the Zoho connector sign-in redirect; reports a port clash. GitHub uses the device flow and needs no redirect.                  |
| `utils/storage.ts`          | `StorageManager` — filesystem reads/writes for snap metadata and files. `isLibraryFile` gates reads of caller-supplied paths.                                                      |
| `utils/file-access.ts`      | Library files as data URLs (`file:read-image`) and `snapflow://` file URL resolution.                                                                                              |
| `utils/external-links.ts`   | `openWebLink` (https only) and `restrictWindowLinks`, applied to every window's contents.                                                                                          |
| `utils/capture-geometry.ts` | Matches a display to its `desktopCapturer` source; maps an overlay selection to a crop rectangle.                                                                                  |
| `utils/pending-capture.ts`  | `PendingCapture` — hands each new screenshot to the editor.                                                                                                                        |
| `utils/dev-env.ts`          | Development runs read `GITHUB_CLIENT_ID` from the project `.env`; `githubClientId()` falls back to the ID embedded at build time.                                                  |
| `utils/secret-box.ts`       | `encryptSecret` / `decryptSecret` — `safeStorage` encryption (AES-256-GCM fallback on Linux without a keyring), used by the AI key store in `ai.ts` and the connector token store. |
| `utils/id-generator.ts`     | Generates snap/issue IDs (date-based, not UUID).                                                                                                                                   |
| `helpers/create-window.ts`  | `BrowserWindow` factory for the main window (persists window state) — re-exported via `helpers/index.ts`.                                                                          |

There is no `tray-icon-manager.ts` — tray menu logic lives inline in `main/main.ts` (`updateTrayMenu()`).
