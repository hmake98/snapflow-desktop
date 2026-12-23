# IPC map — `main/main.ts`

110 IPC channels across 21 namespaces: 101 in `main/main.ts` (renamed from `background.ts`; verify against `grep -c 'ipcMain\.handle(' main/main.ts` if it's been a while — it drifts as features land) and the 9 `account:*` channels in `main/account-ipc.ts`. **Use this instead of reading `main.ts`.** Once you find the channel by name, `grep -n "namespace:action" main/main.ts` lands you on the exact handler.

## Conventions

- All channels follow `namespace:action` (kebab-case action).
- All handlers return `{ success: boolean, data?: T, error?: string }`.
- Renderer calls via `window.api.<method>` (defined in `main/preload.ts`).

## Channels by namespace

### `account:*` — Sign-in (`main/account-ipc.ts`, `main/services/account.ts`)

Those that return data return the `AccountState` (`renderer/types`): `status` (`off`, `signed-out`, `unverified`, `signed-in`), name, email and `resetReady`. The session itself never crosses to the renderer. Main sends `account:changed` with a new state, and `account:error` when a link opened in the browser fails.

- `account:get`
- `account:github-sign-in` — opens the browser; the result arrives as `account:changed`
- `account:refresh` — asks the server again, e.g. whether the email is verified
- `account:request-password-reset` — emails a link; never says whether the account exists
- `account:resend-verification`
- `account:reset-password` — takes the new password once the emailed link was opened
- `account:sign-in`
- `account:sign-out`
- `account:sign-up`

### `agent:*` — Agents on the user's own Claude Code (`main/services/agents/`)

Off unless `SNAPFLOW_AGENTS=1` (`agentsFeatureEnabled`); while off, every `agent:*` channel answers with an error. `app:feature-flags` reports `agents`. The renderer never sends a path or command to run.

- `agent:status` — the installed Claude Code: found or not, version against the tested minimum, signed in or not, with a plain message and the step that fixes it. `{ refresh: true }` checks again.
- `agent:choose-claude-path` — opens a file dialog in the main process; the chosen program is remembered (Settings, Advanced)
- `agent:find-claude-automatically` — forgets the chosen program
- `agent:analyze` — `{ snapId, workspaceId }`: analyses the Snap with Claude Code (`analysisService`) and returns `{ status: "done", record }` or `{ status: "failed", reason, message, action }`. A Snap outside that Workspace is not found. At most 2 at once, one per Snap
- `agent:list-analyses` — `{ snapId, workspaceId }`: `{ records, running }`: the Snap's earlier results, newest first, and whether one is running
- `agent:cancel-analysis` — `{ snapId, workspaceId }`: stops that Snap's analysis. A Snap outside that Workspace is not found

### `app:*` — Window lifecycle (`main/main.ts`)

- `app:feature-flags`
- `app:hide-window`
- `app:quit`
- `app:show-window`

### `capture:*` — Screenshots (`main/services/capture.ts`)

- `capture:active-window`
- `capture:all-screens`
- `capture:cancel-window-select`
- `capture:check-permission`
- `capture:clear-default-screen`
- `capture:full-screen`
- `capture:get-default-screen`
- `capture:get-displays`
- `capture:get-pending` — the capture's `id` links it to what was on screen when it was taken (`captureContextService.noteCapture`)
- `capture:get-window-picker`
- `capture:get-windows`
- `capture:save`
- `capture:screenshot`
- `capture:select-window`
- `capture:selected-region`
- `capture:set-default-screen`
- `capture:specific-screen`

### `clipboard:*` — Paste as bug (`main/services/clipboard.ts`)

- `clipboard:copy-bug-data`
- `clipboard:paste-bug`

### `collector:*` — Debug-session collector (`main/services/debug-collector/`)

- `collector:capture-screenshot`
- `collector:capture-snapshot`
- `collector:get-session`
- `collector:get-timeline`
- `collector:start-session`
- `collector:stop-session`

### `connector:*` — GitHub + Zoho connector config (`main/services/connectors.ts`, `github.ts`, `zoho.ts`)

Tokens never cross to the renderer: `connector:list`, `connector:add` and `connector:update` return configs without them.

- `connector:add`
- `connector:clear-zoho-app` — removes the saved Zoho app details
- `connector:delete`
- `connector:get-github-repos`
- `connector:get-github-user`
- `connector:get-zoho-app` — the user's own Zoho app: whether it is set, and its client ID
- `connector:get-zoho-portals`
- `connector:get-zoho-projects`
- `connector:github-signin` — starts the device flow; returns the code the user enters
- `connector:github-use-token` — a pasted personal access token
- `connector:list`
- `connector:set-zoho-app`
- `connector:update`
- `connector:validate-github`
- `connector:validate-zoho`
- `connector:zoho-signin`

### `debug:*` — Internal diagnostics (`main/main.ts`)

- `debug:test-capture`

### `file:*` — Library file reads (`main/utils/file-access.ts`)

- `file:read-image`

### `home-prefs:*` — Home page UI prefs (`main/services/settings.ts`)

- `home-prefs:get`
- `home-prefs:set`

### `issue:*` — Snap/issue CRUD (`main/services/issues.ts`)

- `issue:create` — also takes `captureId` (the ID the capture arrived with), `annotations` (as data, in pixels of the saved image) and `note` ("What should happen instead?"); writes the Snap's `context.json`
- `issue:delete`
- `issue:delete-from-tracker`
- `issue:list`
- `issue:update`

### `onboarding:*` — Onboarding progress, kept on the computer (`main/services/onboarding.ts`)

- `onboarding:complete`
- `onboarding:get-status`
- `onboarding:set-step`

### `session:*` — Debug-collector session control (`main/services/debug-collector/`)

- `session:discard`
- `session:get-pending`
- `session:is-initialized` — the local profile is ready (`main/services/profile.ts`)
- `session:save-snap` — also takes `note`; writes the Snap's `context.json`
- `session:stop`
- `session:take-screenshot`

### `source:*` — Code Sources (`main/services/code-sources/`)

Off unless `SNAPFLOW_AGENTS=1` (`agentsFeatureEnabled`); while off, every `source:*` channel answers with an error. `app:feature-flags` reports `agents`. All take `workspaceId`; a source of another Workspace is "not found". Only folders today: `source:add-github` comes with GitHub sources.

- `source:add-folder` — opens the folder dialog in the main process (the renderer never sends a path), attaches the folder and starts setup in the background; `data` is `null` when the dialog is cancelled
- `source:list` — each source with `delivery` (`draft-pr`, `patch` or `analysis-only`) and the setup step running now
- `source:refresh` — reads the folder again, keeping what the user edited
- `source:remove` — forgets the source; never touches the user's folder
- `source:setup` — runs or retries setup, or waits for the one already running
- `source:update` — name, role, description, page addresses, language, package manager, commands

Main sends `source:progress` (`sourceId`, `workspaceId`, `state`: `running`, `ready` or `error`, `step`: `check`, `detect` or `read`, `error?`).

### `sync:*` — Send a snap to a tracker (`main/services/tracker-sync.ts`)

There is no cloud sync (ADR-0007).

- `sync:issue`
- `sync:issue-zoho`

### `tenant:*` — Tenants, kept on the computer (`main/services/tenant.ts`)

- `tenant:create`
- `tenant:get`
- `tenant:update`

### `update:*` — Auto-update (`main/services/updater.ts`)

- `update:check`
- `update:check-manual`
- `update:download`
- `update:get-info`
- `update:install`

### `user:*` — The local profile (`main/services/profile.ts`); for sign-in see `account:*`

- `user:get`
- `user:remove-avatar`
- `user:update`
- `user:upload-avatar`

### `util:*` — Misc (`main/utils/external-links.ts`)

- `util:open-external`

(`util:show-notification` was removed — native notifications were replaced by an in-app `CustomEvent` toast that never goes through IPC. See `preload.ts` `showNotification`.)

### `window:*` — BrowserWindow controls

- `window:close`
- `window:is-maximized`
- `window:maximize`
- `window:minimize`

### `workspace:*` — Workspaces, kept on the computer (`main/services/workspace.ts`)

- `workspace:create`
- `workspace:delete`
- `workspace:get-active`
- `workspace:get-user-workspaces`
- `workspace:list`
- `workspace:set-active`
- `workspace:update`

Members and invites (`workspace-member:*`, `workspace:join`, `workspace:get-info`) were removed with the server; a team backend brings them back.

## Finding a handler quickly

```bash
grep -n 'ipcMain.handle("namespace:action"' main/main.ts
```

Returns the exact line for single-line handler declarations. Some handlers wrap the channel name onto its own line — if the direct grep misses, drop the trailing `"` and search just the channel name instead:

```bash
grep -n '"namespace:action"' main/main.ts
```
