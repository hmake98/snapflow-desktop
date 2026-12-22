# Codex Instructions for SnapFlow Desktop

This document contains guidelines for Codex when working on this Electron + Next.js desktop application.

## Project Overview

**SnapFlow Desktop** is a screenshot capture and session capture tool with multi-tenant workspaces, and sync to GitHub and Zoho Projects.

- **Stack**: Electron + Next.js + TypeScript + Tailwind CSS (Nextron framework)
- **Database**: none — no server; data is kept on the computer in electron-store files (`main/data/`, ADR-0007)
- **State Management**: Zustand
- **Auth**: optional Appwrite Cloud account sign-in (ADR-0009); without an Appwrite project the local profile is used with no sign-in
- **Build Tool**: Electron Builder

## Architecture Patterns

### Main Process (`main/background.ts`)

- Handles all Electron lifecycle and IPC communication
- Uses service classes for business logic separation
- IPC handlers use consistent pattern:
  ```typescript
  ipcMain.handle("namespace:action", async (_, args) => {
    try {
      const result = await service.method(args);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: errorMessage };
    }
  });
  ```

### Renderer (`renderer/pages/`)

- Next.js app running in Electron renderer process
- Zustand store in `renderer/store/useStore.ts`
- Components in `renderer/components/`
- Use `window.api.*` for IPC calls (defined in `main/preload.ts`)

### Services (`main/services/`)

- Modular service classes for database, auth, capture, etc.
- All data access goes through services and the `main/data/` stores, not in `background.ts`
- Services should NOT have side effects (no IPC sends, no log spam)

## Key Design Decisions

### 1. Multi-Tenant Workspace Architecture

- Hierarchy: Users → Tenants (organizations) → Workspaces → Snaps
- Roles: `owner | admin | pm | qa | dev | client`
- All snap/issue data is scoped to `workspace_id`
- `WorkspaceSwitcher` component groups workspaces by tenant for multi-org users
- `getUserWorkspaces()` joins with tenant table to include `tenantName`

### 2. Invite & Join Flow

- Removed with the server (ADR-0007): there are no members, invites or join screen until a team backend is added.

### 3. Startup Navigation

- The app opens at `/onboarding` until onboarding is complete, then at `/home`. When the build has an Appwrite project, the app first keeps the user on `/sign-in` until signed in (ADR-0009).

### 4. Onboarding Flow

- Onboarding progress is kept on the computer (`onboardingService`, `main/data/`)
- User can pause/resume from the same step after quitting the app
- Steps: 1 = tenant, 3 = workspace, 4 = connectors (step 2 invite was removed)
- On first launch, snaps an earlier version left on the computer are adopted into local workspaces and onboarding is marked complete

### 5. Screen Recording Permission (macOS)

- On macOS, Electron needs to be restarted after user grants permission
- Permission cache is cleared on app activation and before capture
- `captureService.checkScreenRecordingPermission()` is the source of truth
- On permission denied, shows dialog with link to System Settings

### 6. Auto-Updates

- Uses `update-electron-app` package (not electron-updater)
- One-line initialization: `updateElectronApp()` in production
- Automatic background checking, downloading, and restart prompts
- No custom UI needed — handled by Electron natively

### 7. Session Management

- Optional account sign-in (`main/services/account.ts`, ADR-0009). `profileService` (`main/services/profile.ts`) holds the local profile; `session:is-initialized` reports when it is ready.

### 8. Offline Support

- `useNetworkStatus` hook monitors `navigator.onLine` and syncs to Zustand store
- `useSyncQueue` hook wraps sync operations — queues them when offline, processes on reconnect
- `OfflineBanner` component shows amber (offline) or green (draining queue) status
- Sync queue is stored in Zustand: `syncQueue`, `addToSyncQueue`, `removeFromSyncQueue`

## Common Tasks

### Adding a New IPC Handler

```typescript
// In main/background.ts
ipcMain.handle("feature:do-something", async (_, { param }) => {
  try {
    const result = await someService.doSomething(param);
    return { success: true, data: result };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// In main/preload.ts — expose to renderer
doSomething: (param: Type) => ipcRenderer.invoke('feature:do-something', { param }),

// In renderer component
const result = await window.api.doSomething(param);
```

### Adding Stored Data

- Add method to service class in `main/services/`
- Read and write through the storage interfaces in `main/data/stores.ts`, so a future backend adapter can implement them
- Always include `workspace_id` filter for user-facing queries
- Return `{ success, data, error }` from IPC handler

### Handling macOS Permissions

```typescript
// Always clear cache before checking (capture:check-permission IPC handler)
captureService.clearPermissionCache();
const hasPermission = await captureService.checkScreenRecordingPermission();
```

## Stored Data (Key Records)

```
profile              — the local person using SnapFlow (snapflow-local-data)
tenants              — organizations, owned by the profile
workspaces           — project spaces within a tenant
onboarding           — current_step + is_complete
connectors           — GitHub/Zoho connector configs per workspace (tokens apart, encrypted, in snapflow-tracker-secrets)
snaps                — captures, in snapflow-snaps plus files under ~/SnapFlow
```

## File Structure Key

```
main/
  background.ts           # Electron main process, all IPC handlers
  preload.ts              # IPC bridge (window.api)
  services/               # Business logic
    profile.ts            # Local profile
    capture.ts            # Screenshot capture
    connectors.ts         # Connector CRUD
    github.ts             # GitHub OAuth & API
    issues.ts             # Snap/issue CRUD
    onboarding.ts         # Onboarding progress
    tenant.ts             # Tenant management
    workspace.ts          # Workspaces on this computer
    zoho.ts               # Zoho OAuth & Projects API
  utils/
    storage.ts            # File system storage
    tray-icon-manager.ts  # Tray icon state

renderer/
  pages/                  # Next.js pages
    _app.tsx              # Global providers + useNetworkStatus
    home.tsx              # Dashboard — uses useSyncQueue for offline support
    onboarding.tsx        # Multi-step onboarding (steps 1, 3, 4 — step 2 removed)
    settings.tsx          # Settings (account, connectors, sync, general)
  components/
    ui/
      WorkspaceSwitcher.tsx  # Groups workspaces by tenant for multi-org users
      OfflineBanner.tsx      # Offline/syncing status banner
    settings/
      WorkspacesSection.tsx  # Workspace + org name editing (live UI update on save)
  hooks/
    useNetworkStatus.ts   # navigator.onLine → Zustand isOnline
    useSyncQueue.ts       # Offline-aware sync wrapper
  store/
    useStore.ts           # Zustand — user, workspace, snaps, isOnline, syncQueue
  types/
    index.ts              # WorkspaceWithRole includes tenantName

resources/
```

## Debugging Tips

### Check Logs

```bash
# macOS: ~/Library/Logs/SnapFlow/
# Windows: %APPDATA%/SnapFlow/logs/
# Linux: ~/.config/SnapFlow/logs/
```

### Dev Mode

```bash
npm run dev          # Starts Next.js dev server + Electron
```

### Build

```bash
npm run build        # Next.js build only (CI validation)
npm run build:pack   # Full production build with installers
```

## Performance Considerations

- **Don't** spam IPC calls — batch requests when possible
- **Cache** permission checks (60-second cache in captureService)
- **Debounce** sync operations (prevent concurrent syncs)

## Security Notes

- Always filter by `workspace_id` in the services
- Never log sensitive data (tokens, passwords)
- Store tokens and keys encrypted with `safeStorage` (`main/utils/secret-box.ts`); ship no OAuth client secret
- Never trust client-side auth checks — verify server-side
- Don't hardcode URLs — use environment variables
- Don't commit `.env` with real secrets

## Recent Changes

### 2026-03-31

- Fixed multi-tenant invite/join edge cases:
  - Created `pending_invites` table to track multiple simultaneous invites per user
  - `inviteByEmail` now upserts into `pending_invites` (both admin API and OTP paths)
  - OAuth callback queries `pending_invites` by email instead of user metadata
  - `workspace:join` marks invite accepted and returns `nextPendingInvite` for chaining
  - `join-workspace.tsx` sets active workspace after join + chains to next pending invite
- Fixed TypeScript linting issues (Set spread, syncStatus type, async getSession)
- Fixed Prettier formatting in supabase/templates

### 2026-03-07

- Removed custom updater service, integrated `update-electron-app`
- Fixed macOS permission flow with retry logic

### 2026-03-04

- Implemented persistent onboarding progress tracking
- Added workspace-aware sync service
- Created multi-tenant onboarding flow
- Changed "issues" → "snaps" in database and code
- Implemented offline support with sync queue
- Added branded Supabase email templates
- Removed invite-team step from onboarding flow

## Before Committing

1. `npm run format` — fix Prettier formatting
2. `npm run lint` — check ESLint
3. `npm run type-check` — verify TypeScript
4. `npm run build` — ensure build succeeds
5. No console errors in dev tools
6. Verify no secrets in code/logs

## Git Workflow

- Create feature branches from `main`
- Squash commits before PR (clean history)
- Use conventional commit messages: `feat:`, `fix:`, `refactor:`, `chore:`, etc.
- Never force-push to main
- Test locally before pushing

---

**Last Updated**: 2026-03-31
**Maintained By**: Team
