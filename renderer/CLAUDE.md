# `renderer/` — Next.js app (Electron renderer process)

Loads automatically when Claude reads a file under `renderer/`. Next.js pages in `pages/`, shared UI in `components/`, Zustand store in `store/useStore.ts`, hooks in `hooks/`.

Full page and component inventory in the imported file below.

@docs/pages.md

## Rules

- Use `window.api.*` for any main-process call (defined in `main/preload.ts`). **Never import from `main/`** — cross only via IPC.
- Zustand (`store/useStore.ts`) for app state, not component-local state for anything shared across pages.
- Naming: pages kebab-case matching the route (`annotate-session.tsx`).
- Adding a page: create `pages/<name>.tsx` (route = filename); if it needs a custom window (overlay, picker), that window is opened from the main process via `BrowserWindow` (capture overlays: `main/services/capture-overlays.ts`) and loaded by file path (Nextron routes are static-exported) — that part of the change lives in `main/`, not here.

## Offline sync queue

- `hooks/useNetworkStatus.ts` mirrors `navigator.onLine` into Zustand (`isOnline`). Mounted once in `_app.tsx`.
- `hooks/useSyncQueue.ts` owns the actual queue — its own effect watches `isOnline` and drains `syncQueue` when it flips true. Mounted once, in `home.tsx`. **The queue does not drain while the user is on a page that hasn't mounted this hook.**
- The offline-aware wrappers it exposes (`syncIssue`, `syncIssueToZoho`) queue the operation and return `false` instead of calling the API directly when offline.
- `components/layout/AppShell.tsx` shows the offline/back-online/queue-drained toasts off the same `isOnline` state. There is no separate `OfflineBanner` component — don't go looking for one.

## No sign-in

There is no sign-in, sign-out, password or invite screen (ADR-0007). `_app.tsx` waits for the local profile (`isSessionInitialized`), then sends the user to `/onboarding` until it is complete. Team screens (members, invites, join) return with a team backend.
