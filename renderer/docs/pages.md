# Renderer page inventory — `renderer/pages/`

| Page                   | Purpose                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `_app.tsx`             | Global providers, network status hook, Toaster.                                                                   |
| `500.tsx`              | Error boundary.                                                                                                   |
| `sign-in.tsx`          | Sign in, sign up, check your email, reset a password. Only shown when the build has an account server (ADR-0009). |
| `home.tsx`             | Main dashboard. Snap list with view modes, sort, filters. Uses `useSyncQueue`.                                    |
| `onboarding.tsx`       | Multi-step onboarding (steps 1 = tenant, 3 = workspace, 4 = connectors). Step 2 removed.                          |
| `settings.tsx`         | Tabs: account, connectors, general, and code sources while agents are on.                                         |
| `area-capture.tsx`     | Area-screenshot capture overlay, including the drag-rectangle selection UI.                                       |
| `annotate.tsx`         | Snap annotation editor (Konva).                                                                                   |
| `annotate-session.tsx` | Annotation for debug-collector sessions.                                                                          |
| `window-capture.tsx`   | Window-screenshot capture orchestration.                                                                          |
| `session-hud.tsx`      | Debug-collector session HUD.                                                                                      |

## Key components (`renderer/components/`)

| Component                         | Purpose                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `layout/AppShell.tsx`             | Page chrome. Also owns the offline/back-online and sync-queue-drained toasts (`useStore().isOnline`). There is no separate `OfflineBanner` component — it was folded into the toast system here. |
| `ui/WorkspaceSwitcher.tsx`        | Groups workspaces by tenant for multi-org users.                                                                                                                                                 |
| `settings/WorkspacesSection.tsx`  | Workspace + org name editing, with live UI update on save.                                                                                                                                       |
| `settings/CodeSourcesSection.tsx` | Folders of code in the open workspace: add, edit (`CodeSourceForm.tsx`), refresh, remove. Shown only when `useFeatureFlags().agents` is true.                                                    |

## Picking the right page

- "Where is the snap list rendered?" → `home.tsx`.
- "Where does the app open?" → `main/main.ts` `startRoute()` (sign-in when it is on and needed, onboarding until complete, then Home); `_app.tsx` checks both again on load.
- "Where is the area-selection rectangle drawn?" → `area-capture.tsx`.
