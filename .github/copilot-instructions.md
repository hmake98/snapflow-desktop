# SnapFlow Desktop - AI Coding Agent Instructions

## Project Overview

SnapFlow is an Electron-based desktop app for screenshot capture and session capture with issue tracking (GitHub and Zoho Projects). Built with **Nextron** (Next.js + Electron), TypeScript, Tailwind CSS and Zustand. It has no database server and sign-in is optional (Appwrite accounts, ADR-0009): data stays on the computer (`docs/adr/0007-no-server-now-pocketbase-later.md`).

## Architecture

### Three-Layer Structure

1. **Main Process** (`main/`) - Electron backend, IPC handlers, system integrations
2. **Renderer Process** (`renderer/`) - Next.js frontend, React components, UI
3. **Preload Bridge** (`main/preload.ts`) - Secure IPC communication layer via `contextBridge`

### Critical Data Flow

- **User**: a local profile (`main/services/profile.ts`), created on first launch. Optional sign-in with an Appwrite account (`main/services/account.ts`, ADR-0009)
- **Records**: tenant, workspaces, connectors and onboarding in `electron-store`, behind the storage interfaces in `main/data/stores.ts`
- **Local Storage**: Files in user-specific folders: `~/SnapFlow/Users/{userId}/Captures/{year}/{month}/{day}/{issueId}/`
- **Tracker tokens**: encrypted with `safeStorage`, kept apart from connector records, never sent to the renderer
- **IPC Pattern**: Renderer → `window.api.*` → Preload → Main Process handlers → Services

## Development Commands

```bash
npm run dev              # Start development (Nextron hot-reload on dynamic port)
npm run build            # Production build (creates distributable)
npm run postinstall      # Rebuild native Electron dependencies
npm run format           # Format code with Prettier
npm run lint             # Lint code with ESLint v9
npm run type-check       # TypeScript type checking
```

**Critical Notes**:

- Dev server uses dynamic port passed as `process.argv[2]` to main process
- In development, `main/utils/dev-env.ts` reads a few optional values from `.env` in the project root (see `.env.example`). There is no `dotenv` dependency
- No env vars are required; `GITHUB_CLIENT_ID` (optional, public) enables GitHub device-flow sign-in for the connector; `APPWRITE_ENDPOINT` and `APPWRITE_PROJECT_ID` (optional, public) turn on user accounts

## Key Conventions

### IPC Communication Pattern

- **Main Process**: Define handlers with `ipcMain.handle('channel:action', async (_event, args) => {})`
- **Preload**: Expose methods via `contextBridge` as `window.api.*`
- **Renderer**: Call `await window.api.methodName(args)` (returns `{success: boolean, data?, error?}`)
- **Example**: Saving the profile flows through `renderer/components/settings/AccountSection.tsx` → `window.api.updateUser()` → `main/preload.ts` → `ipcMain.handle('user:update')` → `main/services/profile.ts`
- **Channel Naming**: Use `namespace:action` format (e.g., `user:update`, `capture:screenshot`, `sync:issue`)

### Service Layer Pattern

All business logic lives in `main/services/`:

- `account.ts` - Sign-in with an Appwrite account
- `profile.ts` - The local profile
- `capture.ts` - Screenshot capture using `desktopCapturer` + Electron `nativeImage`
- `issues.ts` - Issue/Snap CRUD (workspace-scoped), stored locally
- `connectors.ts` - Connector CRUD and sync status management
- `github.ts` - GitHub device-flow sign-in, repo listing, and user data
- `zoho.ts` - Zoho OAuth and Projects bug API
- `updater.ts` - Auto-update via `electron-updater` (GitHub releases)
- `tenant.ts` - Multi-organization support with unique slugs, ownership, and admin management
- `workspace.ts` - Workspace CRUD within tenants
- `onboarding.ts` - Step-based onboarding progress tracking (stored locally)

Each service uses the `main/data/` stores or `electron-store` for local app settings.

### Multi-Tenant & Workspace Architecture

**Hierarchy**: Tenant (org) → Workspace (team) → Captures/Issues (workspace-scoped)

- **Tenants**: Top-level organizations with unique slug and owner
- **Workspaces**: Teams within a tenant with their own members and role assignments
- **Roles** (6 types): `owner` (tenant level), `admin`, `pm`, `qa`, `dev`, `client` (workspace level)
- **Data Scoping**: All captures/issues belong to a workspace; services filter by `workspace_id`
- **Members and invites**: none until a team backend is added (ADR-0007)

### State Management

- **Frontend**: Zustand store (`renderer/store/useStore.ts`) for UI state
- **Backend**: none; persistent data is local (`main/data/`)
- **Profile**: `profileService` for the current user
- **Never** store sensitive data in renderer - use IPC to access from main process

### UI Component System

- Radix UI primitives + custom styling (dark mode only)
- Variants with `class-variance-authority` (see `renderer/components/ui/Button.tsx`)
- Tailwind classes: Prefer composition over @apply
- Toast notifications: `sonner` library (`toast.success()`, `toast.error()`)
- Canvas: Konva.js + React-Konva for screenshot annotation (loaded dynamically to avoid SSR issues)

### Window Management

- Main window uses `main/helpers/create-window.ts` for position persistence
- Hide instead of close (minimize to tray): `window.on('close', event.preventDefault())`
- System tray always present with quick actions menu
- **Multi-window types**: Main, window capture overlay, area capture overlay, session HUD

## File Organization Patterns

### Adding New Stored Records

1. Add a store to the interfaces in `main/data/stores.ts` and its local implementation in `main/data/local-stores.ts`
2. Update TypeScript interfaces in `renderer/types/index.ts`
3. Update service methods to use the new store

### Adding New IPC Channels

1. Define in `renderer/types/index.ts` as `IPCChannel` union member
2. Add handler in `main/background.ts` with `ipcMain.handle('namespace:action', async (_event, args) => {})`
3. Expose in `main/preload.ts` via `contextBridge` to `window.api` object
4. TypeScript types auto-exported from preload
5. Use namespace pattern: `tenant:*`, `workspace:*`, `capture:*`, `sync:*`, etc.

**Major Channel Groups** (80+ total):

- `user:*` - The local profile
- `tenant:*` - Create, fetch, list, update tenant operations
- `workspace:*` - Create, fetch, list, update
- `capture:*` - Screenshot operations (with multi-display variants)
- `sync:*` - Sending a snap to GitHub or Zoho
- `connector:*` - GitHub/Zoho OAuth, config, repo/project listing
- `onboarding:*` - Progress tracking and step management
- `issue:*` - Snap/issue CRUD operations

### Adding New Pages

- Create in `renderer/pages/*.tsx`
- Use `useRouter` from `next/router` for navigation
- Load user state in `useEffect`; `_app.tsx` sends unfinished onboarding to `/onboarding`
- All pages assume dark theme (no light mode toggle)

### Adding New Services

- Create class in `main/services/*.ts`
- Take the `main/data/` stores it needs through its constructor, so tests can pass in-memory ones
- Export singleton instance: `export const myService = new MyService()`
- Import and use in `main/background.ts` IPC handlers

## Critical Quirks

### Next.js Static Export

- Config uses `output: 'export'` (no server-side features)
- Dev mode: `distDir: '.next'`, Production: `distDir: '../app'`
- Images must be `unoptimized: true` for Electron compatibility

### Screenshot Flow

1. Capture via `desktopCapturer` → raw buffer
2. Process with `sharp` for thumbnails/cropping
3. Send base64 dataURL to renderer for annotation
4. Save processed buffer to disk after user confirms
5. Snap is stored in workspace-specific directory: `~/SnapFlow/Users/{userId}/{workspaceId}/{year}/{month}/{day}/`

### Connector Sync

- Attachment, update, and deletion behavior for GitHub and Zoho: see `.claude/rules/connectors.md`
- Each issue tracks sync status: `'local' | 'synced' | 'syncing' | 'failed'`

## Type Safety

- Shared types in `renderer/types/index.ts`
- IPC responses always shaped as `{success: boolean, data?: T, error?: string}`
- Snap `type` field is currently a single-value union: `type: 'screenshot'`

## Testing Approach

- Main focus: Manual E2E testing in dev mode
- Unit tests live in `tests/` and run with `npm test` (Vitest)
- Use DevTools in dev: `mainWindow.webContents.openDevTools()` auto-enabled

## Common Tasks

### Adding External Platform Connector

1. Add type to `Connector['type']` union in `renderer/types/index.ts`
2. Create sync method in `main/services/connectors.ts` with dedicated service pattern (see `github.ts` for reference)
3. Add UI controls in `renderer/components/settings/` for OAuth/token config
4. Add IPC handlers in `main/background.ts` for connector operations
5. Keep connector records in the local connector store and tokens in the encrypted secret store (`main/data/tracker-apps.ts`); never send tokens to the renderer
6. Ship no OAuth client secret: use a device flow, a pasted token, or the user's own app details

**Example**: GitHub connector includes `syncToGitHub()` method that creates workspace-scoped issues on GitHub with embedded screenshots and optional attachments

### Adding User Profile Fields

1. Add the field to `Profile` in `main/data/stores.ts`
2. Update `renderer/types/index.ts` User interface to match
3. Update `main/services/profile.ts` methods to handle new fields
4. Update UI components in `renderer/pages/` as needed

### Adding Workspace-Scoped Features

1. Add a store for records carrying `workspaceId` (see "Adding New Stored Records")
2. Add CRUD methods in appropriate service (e.g., `issues.ts`, `workspace.ts`)
3. Add IPC handlers in `main/background.ts` with namespace pattern (`workspace:*`)
4. Add TypeScript types in `renderer/types/index.ts`

### Debugging Issues

- **IPC**: Check `main/background.ts` console (terminal) and renderer DevTools
- **Stored data**: the electron-store JSON files in the app's data folder (`snapflow-local-data`, `snapflow-snaps`)
- **Profile**: `console.log(profileService.getProfile())` in main process
- **Verify preload**: `console.log(window.api)` in renderer

## Environment Setup

### Build Configuration

- **electron-builder.yml**: Never packages `.env`, and no secrets file is bundled
- **Build-time value**: `GITHUB_CLIENT_ID` (public) is embedded from the build environment by `nextron.config.js`
- **Development**: `main/utils/dev-env.ts` reads `GITHUB_CLIENT_ID` from `.env` in the project root at startup
- **Native modules**: Uses `electron-builder` to rebuild for Electron
