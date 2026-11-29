# `main/` — Electron main process

Loads automatically when Claude reads a file under `main/`. Covers `main.ts` (lifecycle, 98 IPC handlers, tray menu — renamed from `background.ts`), `preload.ts`, `services/`, `utils/`, `helpers/`.

Full channel list and service inventory are in the imported files below — read them when you need the exact channel/file, not this summary.

@docs/ipc-map.md
@docs/services.md

## IPC handler pattern

Every handler in `main.ts` follows this exact shape:

```ts
ipcMain.handle("namespace:action", async (_, { param1, param2 }) => {
  try {
    const result = await someService.method(param1, param2);
    return { success: true, data: result };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
});
```

- **Namespace prefix required** — 19 existing namespaces, see `docs/ipc-map.md`. Don't invent a new one without checking an existing one is actually wrong for the job.
- **Return shape is always `{ success, data?, error? }`.** Renderer callers rely on this — never return raw values.
- **Wrap the entire handler body in try/catch.** No exception leaks across the IPC boundary.
- **Business logic lives in services**, not the handler — the handler is a thin adapter.
- **Expose via `preload.ts`** with a typed method on `window.api`. Renderer types auto-derive from `preload.ts`.
- **Naming:** IPC channels `namespace:kebab-case-action`; service methods camelCase; files kebab-case for multi-word (`create-window.ts`).

## Adding a new IPC handler

1. Pick the namespace (see `docs/ipc-map.md`) or confirm none fits before adding one.
2. Add the service method in `services/<area>.ts` — pure business logic, no IPC concerns.
3. Add the handler in `main.ts` (pattern above).
4. Expose in `preload.ts`: `yourAction: (param) => ipcRenderer.invoke("namespace:action", { param })`.
5. Call from renderer via `window.api.yourAction(param)`, check `result.success`.
6. `npm run type-check` — renderer types auto-derive from `preload.ts`.

## Service rules

- Each service is a class exported as a singleton: `export const fooService = new FooService();`.
- No side effects on import — no `ipcMain.on`, no log spam, no I/O at module load.
- Stored records go through services and the storage interfaces in `data/stores.ts` (local implementation `data/local-stores.ts`), so a team backend can implement the same interfaces later (ADR-0007). `main.ts` never reads or writes stores directly.
- Always filter user-facing lookups by `workspace_id` (defense in depth).

## Performance

- Don't spam IPC calls — batch requests when possible.
- Permission checks are cached 60s in `captureService`; `capture:check-permission` force-clears the cache first regardless (see Capture below).
- Tracker writes for one snap run in order (`tracker-sync.ts`), so concurrent syncs cannot race.

## Why `app/` is `__dirname` in production

Nextron bundles `main.ts` into `app/main.js` (per `package.json` `"main": "app/main.js"`). At runtime `__dirname === "<install>/app"`, not `main/`. Resource paths must resolve relative to `app/`, e.g. `path.join(__dirname, "../resources/icon.png")`. This is the single most common source of "file not found" bugs here. Restart Electron (not just the renderer) to pick up main-process changes.

## Capture invariants

- macOS screen-recording permission requires an Electron restart after grant. `captureService.checkScreenRecordingPermission()` is the source of truth; cache cleared on app activation, and `capture:check-permission` always calls `clearPermissionCache()` first.
- On permission denied, show a dialog linking to System Settings — don't fail silently.
- Debug: confirm permission state via `capture:check-permission`, then excerpt the relevant log lines (last error stack + ~20 lines context, never a whole log file).

## Profile, no sign-in

- There is no server and no sign-in (ADR-0007). `profileService` (`services/profile.ts`) creates the local profile on first launch and loads it on every launch, before the window opens; `user:get` returns it and `session:is-initialized` reports it is ready.
- On first launch `data/adopt-local-data.ts` keeps an earlier account's id, name and email (so `~/SnapFlow/Users/<id>` stays in use), adopts snaps already on the computer into local workspaces, and clears the old stored sign-in. Snap files are never moved or deleted.
- The window opens at `/onboarding` until onboarding is complete, then at `/home`.

## Tracker connectors

- Connector records are kept locally; their tokens are kept apart, encrypted with `safeStorage` (`data/tracker-apps.ts` `connectorSecrets()`), and never sent to the renderer (`withoutSecrets` in `services/connectors.ts`). Tokens reach `connector:add` only from the sign-in main holds, never from the renderer.
- **GitHub:** device flow (`githubService.startDeviceFlow` / `waitForDeviceToken`), which needs only the public `GITHUB_CLIENT_ID` (read from the environment, then the ID embedded at build time by `nextron.config.js`; development runs also read it from the project `.env`, `utils/dev-env.ts`). Without it, the user pastes a personal access token (`connector:github-use-token`). No client secret is shipped.
- **Zoho:** each user enters their own Zoho app's client ID and secret (`connector:set-zoho-app`, stored encrypted by `trackerApps`). Sign-in returns to `http://localhost:3000/auth/zoho/callback` (`utils/callback-server.ts`).
- Images go straight into the tracker: committed to the GitHub repository and linked from the issue; attached to a new Zoho bug as files (`zohoService.attachFile`, untested against a live portal, so a failure is reported in the sync message and the bug is kept).

## AI provider config

- Provider routing in `services/ai.ts`. `Provider = "groq" | "openai" | "gemini" | "anthropic"`.
- User-entered API keys live in `ai.ts`'s own electron-store (`snapflow-ai-settings`) via `setApiKey`/`getMaskedKey`/`clearApiKey`, encrypted with `safeStorage` through `utils/secret-box.ts` (plaintext keys from older versions are encrypted on first read). Connector tokens and the user's Zoho app details are kept separately (`data/tracker-apps.ts`). Never log any kind of key.
- IPC surface: `ai:*` (see `docs/ipc-map.md`).

## Auto-updates

`electron-updater` (`services/updater.ts`) is the current mechanism — not `update-electron-app`, despite older docs claiming otherwise. See ADR-0006 for the history of that drift.
