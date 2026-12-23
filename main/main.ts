import path from "path";
import electron from "electron";
import type { OpenDialogOptions } from "electron";
import serve from "electron-serve";
import log from "electron-log";
import { URL } from "url";
import { createWindow, WindowInstance } from "./helpers";
import { issueService, snapEditsFromWindow } from "./services/issues";
import {
  pendingSessionStore,
  sessionForReview,
  type PendingSession,
} from "./services/pending-session";
import { captureService } from "./services/capture";
import { captureOverlayService } from "./services/capture-overlays";
import { shortcutService, SHORTCUTS } from "./services/shortcuts";
import { PendingCapture } from "./utils/pending-capture";
import { connectorService, withoutSecrets } from "./services/connectors";
import { snapDeletionService } from "./services/snap-deletion";
import { editsSharedText, trackerSyncService } from "./services/tracker-sync";
import { updaterService } from "./services/updater";
import { tenantService } from "./services/tenant";
import { workspaceService } from "./services/workspace";
import { onboardingService } from "./services/onboarding";
import { zohoService } from "./services/zoho";
import { githubService } from "./services/github";
import { profileService } from "./services/profile";
import { accountService } from "./services/account";
import { registerAccountIpc } from "./account-ipc";
import { trackerApps } from "./data/tracker-apps";
import { localAccountKeyValue } from "./data/account-session";
import { localSecretKeyValue } from "./data/local-stores";
import { upgradeStoredCredentials } from "./data/upgrade-credentials";
import { requireSecureStorage } from "./utils/secret-box";
import { cleanLogFiles, keepCredentialsOutOfLogs } from "./utils/log-redaction";
import { removeSavedAiKeys } from "./data/remove-ai-keys";
import { clipboardService } from "./services/clipboard";
import { captureContextService } from "./services/capture-context";
import { sessionManager as debugCollector } from "./services/debug-collector";
import { captureScreenSettings, homeScreenSettings } from "./services/settings";
import type { HomeScreenPrefs } from "./services/settings";
import { storageManager } from "./utils/storage";
import {
  libraryFileFromUrl,
  readLibraryFileAsDataUrl,
} from "./utils/file-access";
import { openWebLink, restrictWindowLinks } from "./utils/external-links";
import {
  CallbackServer,
  createOAuthCallbackHandler,
  OAuthStates,
} from "./utils/callback-server";
import { createAccountCallbackHandler } from "./utils/account-callbacks";
import { loadDevEnv } from "./utils/dev-env";
import { agentService } from "./services/agents/agent-service";
import { analysisService } from "./services/agents/analysis-service";
import { codeSourceService } from "./services/code-sources";

const {
  app,
  ipcMain,
  Tray,
  Menu,
  nativeImage,
  BrowserWindow,
  protocol,
  dialog,
  shell,
  screen,
  systemPreferences,
} = electron;

keepCredentialsOutOfLogs();

// Catch any genuinely unhandled promise rejections so they don't crash the app.
process.on("unhandledRejection", (reason: unknown) => {
  log.error("[Process] Unhandled promise rejection:", reason);
});

// Determine if we're in production
const isProd = process.env.NODE_ENV === "production";

// Register custom protocol scheme before app is ready (if available)
if (protocol && protocol.registerSchemesAsPrivileged) {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "snapflow",
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: false,
        bypassCSP: false,
      },
    },
  ]);
}

// Global state
let mainWindow: WindowInstance | null = null;
let tray: typeof Tray.prototype | null = null;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
let isQuitting = false;
const pendingCapture = new PendingCapture();

/** Opens the editor on a new capture and records what was on screen. */
function deliverCapture(
  dataUrl: string,
  mode: string,
  windowId?: string
): void {
  const captureId = pendingCapture.deliver(
    dataUrl,
    mode,
    mainWindow?.webContents
  );
  captureContextService.noteCapture(captureId, mode, windowId);
}

// Only nag once per app run about missing Accessibility permission.
let accessibilityWarningShown = false;
let sessionHudWindow: typeof BrowserWindow.prototype | null = null;
let sessionStatusInterval: ReturnType<typeof setInterval> | null = null;
let pendingSession: PendingSession | null = pendingSessionStore.load();
let pendingZohoTokens: {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  accountsServer?: string;
  apiDomain?: string;
} | null = null;
let pendingGitHubTokens: {
  accessToken: string;
} | null = null;
// Bumped by each GitHub sign-in so an abandoned one stops waiting.
let githubSignInAttempt = 0;

// State tracking for tray actions to prevent race conditions
let isShowingWindow = false;

// Preserve window state before hiding for capture so it can be restored afterward
let windowStateBeforeCapture: {
  isMaximized: boolean;
  isFullScreen: boolean;
} | null = null;

// Current renderer route — updated via "route:change" IPC from _app.tsx
let currentRoute = "";

// Active workspace (set by the renderer on switch)
let activeWorkspaceId: string | null = null;

// A second launch before startup has created the window is ignored.
let isStartupComplete = false;
let hasStartedMainWindow = false;

const oauthStates = new OAuthStates();
const oauthCallbackServer = new CallbackServer(
  createAccountCallbackHandler(
    (kind, params) => accountService.handleCallback(kind, params),
    createOAuthCallbackHandler(oauthStates, (provider, url) => {
      handleZohoCallback(url).catch((err) =>
        log.error(`[OAuth Server] ${provider} callback failed:`, err)
      );
    })
  )
);

/**
 * Where the app opens: the sign-in screen when accounts are set up and nobody
 * is signed in, onboarding until it is finished, then Home.
 */
async function startRoute(): Promise<string> {
  if (accountService.needsSignIn()) return "/sign-in";
  const progress = await onboardingService.getProgress();
  return progress?.isComplete ? "/home" : "/onboarding";
}

const ZOHO_UNAVAILABLE =
  "Add your Zoho app's client ID and secret in Settings → Connectors first.";

function requireZohoApp(): void {
  // Without secure storage, saved app details cannot be read either.
  requireSecureStorage();
  if (!zohoService.isConfigured) throw new Error(ZOHO_UNAVAILABLE);
}

if (isProd) {
  serve({ directory: "app" });
} else {
  if (app && app.setPath) {
    app.setPath("userData", `${app.getPath("userData")} (development)`);
  }

  // In development, quit app when terminal process is killed
  process.on("SIGTERM", () => {
    isQuitting = true;
    if (mainWindow && mainWindow.setQuitting) {
      mainWindow.setQuitting(true);
    }
    if (app) app.quit();
  });

  process.on("SIGINT", () => {
    isQuitting = true;
    if (mainWindow && mainWindow.setQuitting) {
      mainWindow.setQuitting(true);
    }
    if (app) app.quit();
  });

  // Also handle parent process exit (when npm run dev is killed)
  process.on("disconnect", () => {
    isQuitting = true;
    if (mainWindow && mainWindow.setQuitting) {
      mainWindow.setQuitting(true);
    }
    if (app) app.quit();
  });
}

async function createMainWindow() {
  // Set app icon
  const iconPath = isProd
    ? path.join(process.resourcesPath, "icon.png")
    : path.join(__dirname, "../resources/icon.png");

  mainWindow = createWindow(
    "main",
    {
      width: 1200,
      height: 800,
      fullscreen: false,
      icon: iconPath,
      backgroundColor: "#030712", // matches Tailwind bg-gray-950
      titleBarStyle: "hiddenInset", // macOS: keeps native traffic lights, no title text
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    },
    true // Enable preventClose for tray-based application
  );

  // Open maximized (full-size window) instead of fullscreen.
  // Fullscreen hides the macOS menu bar and dock; maximize is the correct behaviour.
  mainWindow.maximize();

  // Re-maximize after every page load (loadURL) so the window never shrinks
  // when navigating to the annotate page.
  mainWindow.webContents.on("did-finish-load", () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMaximized()) {
      mainWindow.maximize();
    }
  });

  // Set Content Security Policy to fix Electron security warning
  mainWindow.webContents.session.webRequest.onHeadersReceived(
    (details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [
            isProd
              ? "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://lh3.googleusercontent.com https://avatars.githubusercontent.com; font-src 'self' data:; connect-src 'self'; media-src 'self' snapflow: blob:"
              : // The Next dev server inlines `var __nextHmrInitialVersion=N;`, and N
                // changes with every hot update, so a hash cannot allow it.
                "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://lh3.googleusercontent.com https://avatars.githubusercontent.com; font-src 'self' data:; connect-src 'self' ws: http://localhost:*; media-src 'self' snapflow: blob:",
          ],
        },
      });
    }
  );

  const port = process.argv[2];

  // Navigate to a route, falling back to /500 on load failure
  const navigateTo = async (route: string) => {
    if (isProd) {
      await mainWindow!.loadURL(`app://.${route}`);
    } else {
      await mainWindow!.loadURL(`http://localhost:${port}${route}`);
      mainWindow!.webContents.openDevTools();
    }
  };

  // Show 500 error page if the renderer fails to load
  mainWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription) => {
      if (errorCode === -3) return; // ERR_ABORTED — user navigated away, not a real failure
      log.error(
        `[Window] Page failed to load (${errorCode}: ${errorDescription})`
      );
      navigateTo("/500").catch((err) =>
        log.error("[Window] Failed to load error page:", err)
      );
    }
  );

  // The renderer checks onboarding again once it loads.
  const initialRoute = await startRoute();
  try {
    await navigateTo(initialRoute);
  } catch (err) {
    log.error("[Window] Initial load failed:", err);
    await navigateTo("/500").catch((e) =>
      log.error("[Window] Failed to load error page:", e)
    );
  }

  // Handle window focus event
  mainWindow.on("focus", async () => {});

  return mainWindow;
}

function createSystemTray() {
  // Get tray icon path - different for dev vs production and OS
  let trayIconPath: string;

  if (isProd) {
    // Use white icon for Windows, regular icon for other platforms
    if (process.platform === "win32") {
      trayIconPath = path.join(process.resourcesPath, "tray-icon-white.png");
    } else {
      trayIconPath = path.join(process.resourcesPath, "tray-icon.png");
    }
  } else {
    // Development mode
    if (process.platform === "win32") {
      trayIconPath = path.join(__dirname, "../resources/tray-icon-white.png");
    } else {
      trayIconPath = path.join(__dirname, "../resources/tray-icon.png");
    }
  }

  const image = nativeImage.createFromPath(trayIconPath);

  // Resize for tray
  const trayIcon = image.resize({ width: 16, height: 16 });
  trayIcon.setTemplateImage(true); // Makes it adapt to light/dark themes on macOS

  tray = new Tray(trayIcon);

  updateTrayMenu();

  tray.setToolTip("SnapFlow");
}

async function takeSessionScreenshot() {
  if (!debugCollector.getActiveSession()) return;
  try {
    // force=true: keyboard-triggered snaps are always intentional
    await debugCollector.captureScreenshot(true, true);
    // Pulse the HUD screenshot count (status interval will update within 1s)
  } catch (err) {
    log.error("[Session] In-session screenshot failed:", err);
  }
}

// Capture actions are unavailable until sign-in and onboarding are done
function isRestrictedRoute(): boolean {
  return ["", "/sign-in", "/onboarding"].includes(currentRoute);
}

function syncGlobalShortcuts() {
  const failed = shortcutService.sync(
    {
      signedIn: !isRestrictedRoute(),
      sessionActive: !!debugCollector.getActiveSession(),
    },
    {
      fullScreen: () => handleScreenshotCapture("fullscreen"),
      currentScreen: () => handleCaptureCurrentScreen(),
      area: () => handleScreenshotCapture("region"),
      session: () => handleCaptureSessionToggle(),
      sessionSnap: () => takeSessionScreenshot(),
    }
  );
  if (failed.length === 0) return;

  dialog
    .showMessageBox({
      type: "warning",
      title: "Keyboard Shortcut Unavailable",
      message: `SnapFlow could not register: ${failed.join(", ")}`,
      detail: [
        "Another application may already be using it.",
        ...failed.map((accelerator) =>
          accelerator === SHORTCUTS.sessionSnap
            ? `${accelerator}: use the Snap button on the session HUD instead.`
            : `${accelerator}: use the SnapFlow tray menu instead.`
        ),
      ].join("\n"),
    })
    .catch((err) => {
      log.error("[Shortcuts] Failed to show warning dialog:", err);
    });
}

function updateTrayMenu() {
  if (!tray) return;

  const restricted = isRestrictedRoute();

  // Determine whether a debug session is active for the session menu label
  const isSessionActive = !!debugCollector.getActiveSession();

  // Build capture menu items (disabled on restricted routes)
  const captureMenuItems: electron.MenuItemConstructorOptions[] = [
    {
      label: "Capture Full Screen",
      accelerator: SHORTCUTS.fullScreen,
      enabled: !restricted,
      click: () => {
        handleScreenshotCapture("fullscreen");
      },
    },
    {
      label: "Capture Current App Screen",
      accelerator: SHORTCUTS.currentScreen,
      enabled: !restricted,
      click: () => {
        handleCaptureCurrentScreen();
      },
    },
    {
      label: "Capture Screen Area",
      accelerator: SHORTCUTS.area,
      enabled: !restricted,
      click: () => {
        handleScreenshotCapture("region");
      },
    },
    {
      label: "Capture Window",
      enabled: !restricted,
      click: () => {
        handleScreenshotCapture("window");
      },
    },
    { type: "separator" },
    {
      label: isSessionActive
        ? "■ Stop Capture Session"
        : "● Start Capture Session",
      accelerator: SHORTCUTS.session,
      enabled: !restricted,
      click: () => {
        handleCaptureSessionToggle();
      },
    },
  ];

  const menuItems: electron.MenuItemConstructorOptions[] = [];

  // Add capture menu items
  menuItems.push(...captureMenuItems);

  const contextMenu = Menu.buildFromTemplate([
    ...menuItems,
    { type: "separator" },
    {
      label: "View My Snaps",
      enabled: !restricted,
      click: async () => {
        try {
          // Show the main window first
          await showMainWindow();

          // Verify window is ready before navigation
          if (!mainWindow || mainWindow.isDestroyed()) {
            log.error("[Tray] Main window not available after showMainWindow");
            dialog.showErrorBox(
              "Window Error",
              "Unable to open the application window. Please try again."
            );
            return;
          }

          // Check if webContents is ready
          if (!mainWindow.webContents) {
            log.error("[Tray] WebContents not available");
            dialog.showErrorBox(
              "Window Error",
              "Application window is not ready. Please try again."
            );
            return;
          }

          // Wait for the page to be ready before navigation
          if (mainWindow.webContents.isLoading()) {
            await new Promise<void>((resolve) => {
              mainWindow!.webContents.once("did-finish-load", () => {
                resolve();
              });
            });
          }

          // Navigate to home page
          mainWindow.webContents.send("navigate", "/home");
        } catch (error) {
          log.error("[Tray] Failed to show snaps:", error);
          dialog.showErrorBox(
            "Navigation Error",
            "Failed to open your snaps. Please try again or restart the application."
          );
        }
      },
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        isQuitting = true;
        if (mainWindow && mainWindow.setQuitting) {
          mainWindow.setQuitting(true);
        }
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
}

/**
 * Handle macOS screen recording permission request flow
 * Shows dialog to user and opens System Settings if requested
 * Returns true if user clicked "Open System Settings", false otherwise
 */

function hideMainWindowForCapture() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    windowStateBeforeCapture = {
      isMaximized: mainWindow.isMaximized(),
      isFullScreen: mainWindow.isFullScreen(),
    };
  }
  mainWindow?.hide();
}

function restoreMainWindowAfterCapture() {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  // Maximize BEFORE show() so the window never flashes at its smaller
  // creation size (1200×800).  Electron allows maximizing a hidden window.
  const wasMaximized = windowStateBeforeCapture?.isMaximized ?? true;
  if (wasMaximized && !mainWindow.isMaximized()) {
    mainWindow.maximize();
  }
  windowStateBeforeCapture = null;

  mainWindow.show();
}

async function showMainWindow() {
  // Prevent concurrent calls to showMainWindow
  if (isShowingWindow) {
    return;
  }

  isShowingWindow = true;

  try {
    // Check if window exists and is not destroyed
    if (!mainWindow || mainWindow.isDestroyed()) {
      await createMainWindow();
    } else {
      // Handle minimized state
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }

      // Handle hidden state
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }

      // Always focus to bring window to front
      mainWindow.focus();
    }
  } catch (error) {
    log.error("[App] Failed to show main window:", error);
    // If showing fails, try to recreate the window
    try {
      mainWindow = null; // Clear the reference
      await createMainWindow();
    } catch (recreateError) {
      log.error("[App] Failed to recreate window:", recreateError);
      // Show user-friendly error dialog
      dialog.showErrorBox(
        "Application Error",
        "Failed to open the application window. Please restart SnapFlow."
      );
    }
  } finally {
    isShowingWindow = false;
  }
}

async function createWindowCaptureOverlay() {
  await captureOverlayService.openWindowPicker(async (displayId) => {
    const { image } = await captureService.grabDisplay(displayId);
    const windows = await captureService.getAvailableWindows();
    return { backgroundDataUrl: image.toDataURL(), windows };
  });
}

function cancelCaptureOverlay() {
  captureOverlayService.close();
  restoreMainWindowAfterCapture();
  mainWindow?.focus();
}

function configureCaptureOverlays() {
  captureOverlayService.configure({
    preloadPath: path.join(__dirname, "preload.js"),
    loadRoute: (window, route) =>
      window.loadURL(
        isProd
          ? `app://.${route}`
          : `http://localhost:${process.argv[2]}${route}`
      ),
    onCancel: cancelCaptureOverlay,
  });
}

async function createSessionHudWindow() {
  if (sessionHudWindow && !sessionHudWindow.isDestroyed()) return;

  const { screen: electronScreen } = electron;
  const primaryDisplay = electronScreen.getPrimaryDisplay();
  const { width, height } = primaryDisplay.workAreaSize;
  const { x: dx, y: dy } = primaryDisplay.workArea;

  const hudWidth = 380;
  const hudHeight = 84;
  const margin = 20;

  sessionHudWindow = new BrowserWindow({
    width: hudWidth,
    height: hudHeight,
    x: dx + width - hudWidth - margin,
    y: dy + height - hudHeight - margin,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    movable: true,
    hasShadow: false,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });

  sessionHudWindow.setAlwaysOnTop(true, "floating", 3);
  sessionHudWindow.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
  });
  if (process.platform === "darwin") app.dock?.show();

  // Prevent HUD from appearing in screenshots/screen recordings.
  // Skip in dev so the window is actually visible during development.
  if (isProd) {
    sessionHudWindow.setContentProtection(true);
  }

  // Register ready-to-show BEFORE loadURL — the event can fire while the
  // await is in progress; registering after means it's already been missed
  // and show() is never called, leaving the window permanently hidden.
  sessionHudWindow.once("ready-to-show", () => {
    sessionHudWindow?.show();
  });

  if (isProd) {
    await sessionHudWindow.loadURL("app://./session-hud");
  } else {
    const port = process.argv[2];
    await sessionHudWindow.loadURL(`http://localhost:${port}/session-hud`);
  }

  // Fallback: if ready-to-show already fired during loadURL (race condition
  // edge case), force-show the window now if it's still hidden.
  if (
    sessionHudWindow &&
    !sessionHudWindow.isDestroyed() &&
    !sessionHudWindow.isVisible()
  ) {
    sessionHudWindow.show();
  }

  sessionHudWindow.on("closed", () => {
    sessionHudWindow = null;
    if (sessionStatusInterval) {
      clearInterval(sessionStatusInterval);
      sessionStatusInterval = null;
    }
  });

  // Push live status to HUD every second
  sessionStatusInterval = setInterval(() => {
    const active = debugCollector.getActiveSession();
    if (!active || !sessionHudWindow || sessionHudWindow.isDestroyed()) return;
    const elapsed = Date.now() - active.start_time;
    sessionHudWindow.webContents.send("session:status", {
      elapsed,
      screenshots: active.screenshots.length,
      events: active.events.length,
    });
  }, 1000);
}

function closeSessionHudWindow() {
  if (sessionStatusInterval) {
    clearInterval(sessionStatusInterval);
    sessionStatusInterval = null;
  }
  if (sessionHudWindow && !sessionHudWindow.isDestroyed()) {
    sessionHudWindow.close();
    sessionHudWindow = null;
  }
}

function showScreenshotError(error: unknown) {
  dialog.showErrorBox(
    "Screenshot Error",
    error instanceof Error && error.message
      ? error.message
      : "Failed to capture screenshot. Please try again."
  );
}

async function handleScreenshotCapture(
  mode: "fullscreen" | "window" | "region" | "all-screens" | "specific-screen",
  screenId?: string
) {
  // The overlay already on screen owns the next capture.
  if (captureOverlayService.isOpen) return;

  try {
    // For window mode, create a transparent overlay for window selection
    if (mode === "window") {
      hideMainWindowForCapture();

      // Wait a bit for window to hide
      await new Promise((resolve) => setTimeout(resolve, 300));

      // Create transparent overlay window for window selection
      await createWindowCaptureOverlay();
      return;
    }

    if (mode === "region") {
      hideMainWindowForCapture();

      // Wait a bit for window to hide (reduced delay for smoother UX)
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Create transparent overlay window for area selection
      await captureOverlayService.openArea();
      return;
    }

    // For fullscreen, auto-upgrade to all-screens when multiple displays are connected
    let resolvedMode = mode as
      "fullscreen" | "window" | "region" | "all-screens" | "specific-screen";

    if (mode === "fullscreen" && screen.getAllDisplays().length > 1) {
      resolvedMode = "all-screens";
    }

    hideMainWindowForCapture();
    await new Promise((resolve) => setTimeout(resolve, 300));

    const captureOptions: {
      mode:
        "fullscreen" | "window" | "region" | "all-screens" | "specific-screen";
      screenId?: string;
    } = { mode: resolvedMode };

    if (resolvedMode === "specific-screen" && screenId) {
      captureOptions.screenId = screenId;
    }

    const { dataUrl } = await captureService.captureScreenshot(captureOptions);

    // Opens the editor with client-side navigation (preserves app state)
    deliverCapture(dataUrl, mode);

    // Then show and focus the window, restoring maximized/fullscreen state
    restoreMainWindowAfterCapture();
    mainWindow?.focus();
  } catch (error) {
    log.error("[Tray] Failed to capture screenshot:", error);
    restoreMainWindowAfterCapture();
    mainWindow?.focus();
    showScreenshotError(error);
  }
}

/**
 * Capture the display that currently contains the mouse cursor.
 * Falls back to fullscreen if the display cannot be identified.
 */
async function handleCurrentAppScreenCapture(displayId: number) {
  hideMainWindowForCapture();
  await new Promise((resolve) => setTimeout(resolve, 300));

  const { dataUrl } = await captureService.captureSpecificScreen(
    displayId,
    true
  );
  deliverCapture(dataUrl, "specific-screen");
  restoreMainWindowAfterCapture();
  mainWindow?.focus();
}

async function handleCaptureCurrentScreen() {
  if (captureOverlayService.isOpen) return;

  try {
    const allDisplays = screen.getAllDisplays();

    // 1. User-saved preference
    const savedId = captureScreenSettings.getDefaultScreenId();
    if (savedId !== null) {
      const saved = allDisplays.find((d) => d.id === savedId);
      if (saved) {
        await handleCurrentAppScreenCapture(saved.id);
        return;
      }
      // Saved display no longer connected — clear stale preference
      log.warn("[Tray] Saved default screen not found, clearing preference");
      captureScreenSettings.clearDefaultScreenId();
    }

    // 2. Fallback — display where the cursor currently is
    const cursorPoint = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursorPoint);
    await handleCurrentAppScreenCapture(display.id);
  } catch (error) {
    log.error("[Tray] Failed to capture current app screen:", error);
    await handleScreenshotCapture("fullscreen");
  }
}

/**
 * Toggle the debug collector session on/off.
 * When a session starts, background event tracking begins and the tray
 * label reflects the active state.  Pressing the shortcut again stops
 * the session and saves the timeline.
 */
const UNSAVED_SESSION_MESSAGE =
  "Review or discard the unsaved session from the banner on Home before starting a new one.";

function handleCaptureSessionToggle() {
  const active = debugCollector.getActiveSession();
  if (active) {
    try {
      // Build timeline BEFORE stopping (requires active session)
      let timeline: unknown[] = [];
      try {
        timeline = debugCollector.getSessionTimeline();
      } catch {
        // ignore — timeline is best-effort
      }

      const session = debugCollector.stopSession();

      closeSessionHudWindow();

      // Nothing to review — skip the review screen entirely instead of
      // sending the user to an empty annotate-session page.
      if (session.screenshots.length === 0) {
        log.info(
          "[Session] Session ended with no snaps captured; skipping review screen"
        );
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("collector:session-stopped", session);
        }
        dialog
          .showMessageBox({
            type: "info",
            title: "Session Not Saved",
            message: "The session ended without any screenshots",
            detail:
              "A session is saved only when it has at least one screenshot. During a session, take one with Ctrl+Shift+S or the screenshot button on the session bar.",
          })
          .catch((err) => {
            log.error("[Session] Failed to show empty-session notice:", err);
          });
        updateTrayMenu();
        syncGlobalShortcuts();
        return;
      }

      pendingSession = sessionForReview(session, timeline);
      pendingSessionStore.save(pendingSession);

      // Navigate to the session review page.
      // Order matters on macOS:
      //   1. restore()  — un-minimize a dock-minimized window first; calling
      //                   maximize() on a minimized window is a no-op on macOS.
      //   2. maximize() — ensure full-screen size before show() so there is no
      //                   1200×800 creation-size flash.
      //   3. show()     — make the window visible / bring it to front.
      //   4. focus()    — give it keyboard focus.
      //   5. send()     — deliver the navigate event to the now-visible renderer.
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        if (!mainWindow.isMaximized()) mainWindow.maximize();
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send("navigate", "/annotate-session");
        mainWindow.webContents.send("collector:session-stopped", session);
      }
    } catch (err) {
      log.error("[Session] Failed to stop capture session:", err);
      closeSessionHudWindow();
    }
  } else if (pendingSession) {
    dialog
      .showMessageBox({
        type: "info",
        title: "Unsaved Session",
        message: UNSAVED_SESSION_MESSAGE,
      })
      .catch((err) => {
        log.error("[Session] Failed to show unsaved-session notice:", err);
      });
  } else {
    try {
      debugCollector.startSession();
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send("collector:session-started");
      }
      // Create floating HUD
      createSessionHudWindow().catch((err) => {
        log.error("[Session] Failed to create HUD window:", err);
      });

      // Click/action-key tracking (uiohook-napi) needs macOS Accessibility
      // permission. Screenshots still work without it — just warn once per
      // app run instead of silently dropping event tracking.
      if (
        process.platform === "darwin" &&
        !accessibilityWarningShown &&
        !systemPreferences.isTrustedAccessibilityClient(false)
      ) {
        accessibilityWarningShown = true;
        dialog
          .showMessageBox({
            type: "warning",
            title: "Accessibility Permission Needed",
            message: "Click and key tracking is unavailable",
            detail:
              "Grant SnapFlow Accessibility access in System Settings to record clicks and action keys during a session. Typed text is never recorded. Screenshots will still be captured either way.",
            buttons: ["Open System Settings", "Continue Without"],
            defaultId: 0,
            cancelId: 1,
          })
          .then(({ response }) => {
            if (response === 0) {
              shell.openExternal(
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
              );
            }
          })
          .catch((err) => {
            log.error("[Session] Failed to show accessibility dialog:", err);
          });
      }
    } catch (err) {
      log.error("[Session] Failed to start capture session:", err);
    }
  }
  updateTrayMenu();
  syncGlobalShortcuts();
}

/**
 * Handle Zoho OAuth callback
 */
const handleZohoCallback = async (url: string) => {
  try {
    const parsedUrl = new URL(url);

    const code = parsedUrl.searchParams.get("code");
    const error = parsedUrl.searchParams.get("error");
    const errorDescription = parsedUrl.searchParams.get("error_description");
    const accountsServer = parsedUrl.searchParams.get("accounts-server");
    const _location = parsedUrl.searchParams.get("location");

    if (error) {
      log.warn(
        "[Zoho OAuth] Authorization error from Zoho:",
        error,
        errorDescription
      );
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
        mainWindow.webContents.send(
          "zoho-oauth-error",
          `Authorization failed: ${error} - ${errorDescription}`
        );
      }
      return;
    }

    if (!code) {
      log.warn("[Zoho OAuth] No authorization code in callback URL");
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
        mainWindow.webContents.send(
          "zoho-oauth-error",
          "No authorization code received"
        );
      }
      return;
    }

    // Zoho names the user's regional accounts server; it must be one of Zoho's
    // before the client secret is sent there.
    const accountsServerUrl = accountsServer || "https://accounts.zoho.com";
    zohoService.setAccountsServer(accountsServerUrl);

    const tokens = await zohoService.exchangeCodeForTokens(code);

    // Update API domain if provided in token response
    if (tokens.apiDomain) {
      zohoService.setAccountsServer(accountsServerUrl, tokens.apiDomain);
    }

    // Normalize apiDomain to just the domain
    let normalizedApiDomain = tokens.apiDomain;
    if (normalizedApiDomain) {
      // First, try to parse as URL if it looks like one
      if (normalizedApiDomain.includes("://")) {
        try {
          const url = new URL(normalizedApiDomain);
          normalizedApiDomain = url.hostname;
        } catch (_e) {
          log.warn(
            "[Zoho OAuth] Failed to parse api_domain as URL, using as-is:",
            normalizedApiDomain
          );
        }
      }

      // Remove www. prefix if present
      if (normalizedApiDomain && normalizedApiDomain.startsWith("www.")) {
        normalizedApiDomain = normalizedApiDomain.replace("www.", "");
      }
    }

    // Store tokens temporarily in memory until connector is saved
    pendingZohoTokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: Date.now() + tokens.expiresIn * 1000,
      accountsServer: accountsServerUrl,
      apiDomain:
        normalizedApiDomain ||
        (accountsServer ? accountsServer.replace("accounts.", "") : undefined),
    };

    // Notify renderer that OAuth is complete
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
      mainWindow.webContents.send("zoho-oauth-success");
    }
  } catch (error) {
    log.error("[Zoho OAuth] ✗ Error handling callback");
    log.error(
      "[Zoho OAuth] Error type:",
      error instanceof Error ? error.constructor.name : typeof error
    );
    log.error(
      "[Zoho OAuth] Error message:",
      error instanceof Error ? error.message : String(error)
    );
    if (error instanceof Error && error.stack) {
      log.error("[Zoho OAuth] Stack trace:", error.stack);
    }
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
      const errorMsg = error instanceof Error ? error.message : "Unknown error";
      mainWindow.webContents.send("zoho-oauth-error", errorMsg);
    }
  }
};

// Request single instance lock
if (app && app.requestSingleInstanceLock) {
  const gotTheLock = app.requestSingleInstanceLock();

  if (!gotTheLock) {
    // Another instance is already running, quit this one
    app.quit();
  } else {
    // A second launch brings the running app forward.
    app.on("second-instance", async () => {
      if (isStartupComplete) await showMainWindow();
    });

    (async () => {
      await app.whenReady();

      // Development builds may take a few settings from the project .env.
      loadDevEnv(app.isPackaged);

      // Serves library files to the renderer as snapflow:// URLs.
      protocol.registerFileProtocol("snapflow", (request, callback) => {
        const rawUrl = request.url;
        try {
          const filePath = libraryFileFromUrl(rawUrl);

          if (filePath) {
            callback({ path: filePath });
          } else {
            log.error("File not found in the library:", rawUrl);
            callback({ error: -6 }); // FILE_NOT_FOUND
          }
        } catch (error) {
          log.error("Error loading file:", error);
          callback({ error: -2 }); // FAILED
        }
      });

      removeSavedAiKeys(app.getPath("userData"));
      cleanLogFiles();
      try {
        upgradeStoredCredentials([
          localAccountKeyValue(),
          localSecretKeyValue(),
        ]);
      } catch (err) {
        log.error("[App] Could not check the stored credentials:", err);
      }

      // Runs before anything can read saved sessions
      await issueService.removeRecordedText().catch((err) => {
        log.error("[App] Could not clean saved session activity:", err);
      });

      // The local profile, and on first launch the adoption of snaps already
      // on this computer. Must finish before the window asks for the user.
      await profileService.initialize().catch((err) => {
        log.error("[App] Could not load the local profile:", err);
      });
      // The renderer calls IPC as soon as it loads, so register handlers
      // before any window exists.
      setupIPCHandlers();

      // After the handlers: a session dropped here drops pending tracker
      // sign-ins through what registering them attached. Stored tracker
      // credentials stay locked until this has run.
      try {
        accountService.start();
      } catch (err) {
        log.error("[App] Could not restore the account session:", err);
      }

      await storageManager.ensureDirectories();

      // Remove the menu bar entirely for Windows/Linux
      Menu.setApplicationMenu(null);

      configureCaptureOverlays();

      // Listen before the window loads: the first route report decides whether
      // capture shortcuts are registered.
      trackRendererRoute();

      // Create main window
      hasStartedMainWindow = true;
      await createMainWindow();

      // Start the sign-in callback server (localhost HTTP server). A port
      // clash is reported to the user when they start a sign-in.
      oauthCallbackServer.ensureListening().catch(() => undefined);

      // Create system tray
      createSystemTray();

      // Register global keyboard shortcuts
      syncGlobalShortcuts();

      // Listen for display changes to update tray menu and self-heal preferences
      screen.on("display-added", (_event, _display) => {
        updateTrayMenu();
        // Notify renderer so DisplaysSection refreshes automatically
        mainWindow?.webContents.send("displays:changed", {
          displays: captureService.getAvailableDisplays(),
        });
      });

      screen.on("display-removed", (_event, display) => {
        updateTrayMenu();

        // If the removed display was the user's saved default, clear the stale
        // preference so captures fall back to cursor-based auto-detection.
        const savedId = captureScreenSettings.getDefaultScreenId();
        if (savedId !== null && savedId === display.id) {
          captureScreenSettings.clearDefaultScreenId();
          mainWindow?.webContents.send("displays:default-cleared", {
            removedDisplayId: display.id,
          });
        }

        // Notify renderer regardless (display list has changed)
        mainWindow?.webContents.send("displays:changed", {
          displays: captureService.getAvailableDisplays(),
        });
      });

      screen.on("display-metrics-changed", () => {
        updateTrayMenu();
        mainWindow?.webContents.send("displays:changed", {
          displays: captureService.getAvailableDisplays(),
        });
      });

      // Initialize auto-updater (only in production)
      if (isProd) {
        updaterService.init();
        updaterService.setMainWindow(mainWindow);
        // Check for updates after a 3-second delay (don't block startup)
        setTimeout(() => {
          updaterService
            .checkForUpdates()
            .catch((err) =>
              log.warn("[Update] Background check failed:", err.message)
            );
        }, 3000);
      }

      isStartupComplete = true;
    })();
  }
}

// Prevent app from quitting when all windows are closed
if (app && app.on) {
  app.on("web-contents-created", (_event, contents) => {
    restrictWindowLinks(contents);
  });

  app.on("window-all-closed", () => {
    // Do nothing, keep app running in tray
  });

  // Unregister all shortcuts before quit
  app.on("will-quit", () => {
    electron.globalShortcut.unregisterAll();
  });
}

// The snap may be gone (never existed, or deleted mid-sync); the sync error is what to report.
async function markTrackerSyncFailed(snapId: string) {
  try {
    await issueService.updateSyncStatus(snapId, "failed");
  } catch (error) {
    log.warn("[Sync] Could not mark snap as failed:", error);
  }
}

// Renderer notifies main of the current page so tray and shortcuts can update
function trackRendererRoute() {
  ipcMain.on("route:change", (event, route: string) => {
    // Overlay and HUD windows run the same app and report their own routes
    if (event.sender !== mainWindow?.webContents) return;
    currentRoute = route;
    updateTrayMenu();
    // Before the tray exists, startup has not registered shortcuts yet
    if (tray) syncGlobalShortcuts();
  });
}

// Setup IPC Handlers function
function setupIPCHandlers() {
  if (!ipcMain) return;

  const fail = (label: string, error: unknown) => {
    log.error(`[IPC] ${label}:`, error);
    return {
      success: false,
      error:
        error instanceof Error ? error.message : "An unexpected error occurred",
    };
  };

  const requireUserId = () => {
    const userId = profileService.getUserId();
    if (!userId) throw new Error("Profile not ready yet");
    return userId;
  };

  registerAccountIpc({
    send: (channel, ...args) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.webContents.send(channel, ...args);
    },
    show: () => void showMainWindow(),
    ensureListening: () => oauthCallbackServer.ensureListening(),
    dropPendingTrackerSignIns: () => {
      githubSignInAttempt++;
      oauthStates.drop("zoho");
      pendingGitHubTokens = null;
      pendingZohoTokens = null;
    },
  });

  // Profile handlers — the local person using SnapFlow.
  ipcMain.handle("user:get", async () => {
    try {
      return { success: true, data: profileService.getProfile() };
    } catch (error) {
      return fail("Get profile", error);
    }
  });

  ipcMain.handle("session:is-initialized", () => {
    return { success: true, data: profileService.isInitialized() };
  });

  ipcMain.handle(
    "user:update",
    async (
      _event,
      { updates }: { updates: { name?: string; email?: string } }
    ) => {
      try {
        return { success: true, data: profileService.updateProfile(updates) };
      } catch (error) {
        return fail("Update profile", error);
      }
    }
  );

  ipcMain.handle(
    "user:upload-avatar",
    async (
      _event,
      { fileData, mimeType }: { fileData: number[]; mimeType: string }
    ) => {
      try {
        const user = profileService.setAvatar(Buffer.from(fileData), mimeType);
        return { success: true, data: user };
      } catch (error) {
        return fail("Upload avatar", error);
      }
    }
  );

  ipcMain.handle("user:remove-avatar", async () => {
    try {
      return { success: true, data: profileService.removeAvatar() };
    } catch (error) {
      return fail("Remove avatar", error);
    }
  });

  // Tenant handlers
  ipcMain.handle("tenant:create", async (_event, { name, description }) => {
    try {
      const tenant = await tenantService.createTenant(
        requireUserId(),
        name,
        description
      );
      return { success: true, data: tenant };
    } catch (error) {
      return fail("Create tenant", error);
    }
  });

  ipcMain.handle("tenant:get", async () => {
    try {
      const tenant = await tenantService.getTenantByOwner(requireUserId());
      return { success: true, data: tenant };
    } catch (error) {
      return fail("Get tenant", error);
    }
  });

  ipcMain.handle(
    "tenant:update",
    async (_event, { tenantId, name, description }) => {
      try {
        const tenant = await tenantService.updateTenant(
          tenantId,
          requireUserId(),
          { name, description }
        );
        return { success: true, data: tenant };
      } catch (error) {
        return fail("Update tenant", error);
      }
    }
  );

  // Active workspace tracking (persisted to disk so it survives app restarts)
  ipcMain.handle("workspace:set-active", (_event, { workspaceId }) => {
    activeWorkspaceId = workspaceId ?? null;
    homeScreenSettings.update({ activeWorkspaceId });
    return { success: true };
  });

  ipcMain.handle("workspace:get-active", () => {
    if (activeWorkspaceId == null) {
      activeWorkspaceId = homeScreenSettings.get().activeWorkspaceId;
    }
    return { success: true, data: activeWorkspaceId };
  });

  // Workspace handlers
  ipcMain.handle(
    "workspace:create",
    async (_event, { tenantId, name, description }) => {
      try {
        const workspace = await workspaceService.createWorkspace(
          requireUserId(),
          tenantId,
          name,
          description
        );
        return { success: true, data: workspace };
      } catch (error) {
        return fail("Create workspace", error);
      }
    }
  );

  ipcMain.handle("workspace:list", async (_event, { tenantId }) => {
    try {
      const workspaces = await workspaceService.listWorkspaces(tenantId);
      return { success: true, data: workspaces };
    } catch (error) {
      return fail("List workspaces", error);
    }
  });

  ipcMain.handle(
    "workspace:update",
    async (_event, { workspaceId, name, description }) => {
      try {
        const workspace = await workspaceService.updateWorkspace(
          workspaceId,
          requireUserId(),
          { name, description }
        );
        return { success: true, data: workspace };
      } catch (error) {
        return fail("Update workspace", error);
      }
    }
  );

  ipcMain.handle("workspace:delete", async (_event, { workspaceId }) => {
    try {
      await workspaceService.deleteWorkspace(workspaceId, requireUserId());
      await connectorService.deleteWorkspaceConnectors(workspaceId);
      codeSourceService.removeWorkspaceSources(workspaceId);
      if (activeWorkspaceId === workspaceId) {
        activeWorkspaceId = null;
        homeScreenSettings.update({ activeWorkspaceId: null });
      }
      return { success: true };
    } catch (error) {
      return fail("Delete workspace", error);
    }
  });

  ipcMain.handle("workspace:get-user-workspaces", async () => {
    try {
      const workspaces =
        await workspaceService.getUserWorkspaces(requireUserId());
      return { success: true, data: workspaces };
    } catch (error) {
      return fail("Get user workspaces", error);
    }
  });

  ipcMain.handle("onboarding:get-status", async () => {
    try {
      const userId = requireUserId();
      const tenant = await tenantService.getTenantByOwner(userId);
      const workspaces = tenant
        ? await workspaceService.listWorkspaces(tenant.id)
        : [];
      const workspace = workspaces[0] ?? null;
      const connectors = workspace
        ? await connectorService.getConnectors(workspace.id)
        : [];

      const hasTenant = !!tenant;
      const hasWorkspace = !!workspace;
      // Onboarding is complete after creating tenant + workspace (connectors optional)
      const isComplete = hasTenant && hasWorkspace;

      await onboardingService.initializeProgress();
      const progress = (await onboardingService.getProgress())!;
      let currentStep = progress.currentStep;
      if (isComplete && !progress.isComplete) {
        currentStep = 5;
        await onboardingService.complete();
      } else if (progress.isComplete) {
        currentStep = 5;
      }

      return {
        success: true,
        data: {
          hasTenant,
          hasWorkspace,
          hasConnector: connectors.length > 0,
          isComplete,
          currentStep,
          userType: "owner",
          tenant: tenant ?? undefined,
          workspace: workspace ?? undefined,
        },
      };
    } catch (error) {
      return fail("Get onboarding status", error);
    }
  });

  ipcMain.handle("onboarding:set-step", async (_event, { step }) => {
    try {
      await onboardingService.setStep(step);
      return { success: true };
    } catch (error) {
      return fail("Set onboarding step", error);
    }
  });

  ipcMain.handle("onboarding:complete", async () => {
    try {
      const tenant = await tenantService.getTenantByOwner(requireUserId());
      const workspaces = tenant
        ? await workspaceService.listWorkspaces(tenant.id)
        : [];
      if (workspaces.length === 0) {
        return {
          success: false,
          error: "Complete workspace setup before finishing onboarding",
        };
      }
      await onboardingService.complete();
      return { success: true };
    } catch (error) {
      return fail("Complete onboarding", error);
    }
  });

  // Issue handlers
  ipcMain.handle(
    "issue:create",
    async (
      _event,
      {
        userId,
        title,
        type,
        filePath,
        description,
        thumbnailPath,
        workspaceId,
        captureId,
        annotations,
        note,
      }
    ) => {
      try {
        const context = await captureContextService.forScreenshot({
          captureId,
          annotations,
          note,
        });
        const issue = await issueService.createIssue(
          userId,
          title,
          type,
          filePath,
          description,
          thumbnailPath,
          workspaceId,
          context
        );

        return { success: true, data: issue };
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : "An unexpected error occurred";
        log.error("IPC Handler error:", error);
        return { success: false, error: errorMessage };
      }
    }
  );

  ipcMain.handle("issue:list", async (_event, { userId, workspaceId }) => {
    try {
      const issues = issueService.getIssues(userId, workspaceId);
      return { success: true, data: issues };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("issue:update", async (_event, { issueId, updates: raw }) => {
    try {
      const updates = snapEditsFromWindow(raw);
      const previous = issueService.getIssueById(issueId);
      const issue = await issueService.updateIssue(issueId, updates);

      // Propagate updates to external platforms if title/description/tags changed
      const hasMetadataUpdates = editsSharedText(updates);

      let warnings: string[] = [];

      if (hasMetadataUpdates) {
        warnings = await trackerSyncService.pushEdit(previous, issue);
      }

      return {
        success: true,
        data: issue,
        warnings: warnings.length > 0 ? warnings : undefined,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("issue:delete", async (_event, { issueId }) => {
    try {
      const { trackerLinks, warnings } =
        await snapDeletionService.deleteSnap(issueId);

      return {
        success: true,
        data: { trackerLinks },
        warnings: warnings.length > 0 ? warnings : undefined,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("issue:delete-from-tracker", async (_event, { links }) => {
    try {
      const warnings = await connectorService.removeFromTrackers(links);

      return {
        success: true,
        warnings: warnings.length > 0 ? warnings : undefined,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Capture handlers - Core functions
  ipcMain.handle("capture:full-screen", async () => {
    try {
      const result = await captureService.captureScreenshot({
        mode: "fullscreen",
      });
      return {
        success: true,
        data: { buffer: Array.from(result.buffer), dataUrl: result.dataUrl },
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("capture:active-window", async () => {
    try {
      const result = await captureService.captureScreenshot({ mode: "window" });
      return {
        success: true,
        data: { buffer: Array.from(result.buffer), dataUrl: result.dataUrl },
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("capture:selected-region", async (_event, { bounds }) => {
    try {
      const result = await captureService.captureScreenshot({
        mode: "region",
        bounds,
      });
      return {
        success: true,
        data: { buffer: Array.from(result.buffer), dataUrl: result.dataUrl },
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Legacy capture handler (kept for backward compatibility)
  ipcMain.handle(
    "capture:screenshot",
    async (event, { mode, windowId, bounds, viewport }) => {
      try {
        // The sender identifies the display; read it before closing overlays
        const target = captureOverlayService.getAreaTarget(event.sender.id);
        const region = target ? { ...target, viewport } : undefined;

        // Close overlay windows before capturing so they don't appear in the screenshot
        if (captureOverlayService.isOpen) {
          captureOverlayService.close();
          // Wait for the OS compositor to fully remove overlays from screen
          await new Promise((resolve) => setTimeout(resolve, 150));
        }

        const result = await captureService.captureScreenshot({
          mode,
          windowId,
          bounds,
          region,
        });

        // Navigate to annotate page using client-side navigation (preserves app state)
        restoreMainWindowAfterCapture();
        mainWindow?.focus();
        deliverCapture(result.dataUrl, mode, windowId);

        return { success: true, data: result };
      } catch (error) {
        log.error("[IPC Capture] Error:", error);
        // Close overlay and show main window even on error
        cancelCaptureOverlay();
        showScreenshotError(error);
        const errorMessage =
          error instanceof Error
            ? error.message
            : "An unexpected error occurred";
        log.error("IPC Handler error:", error);
        return { success: false, error: errorMessage };
      }
    }
  );

  ipcMain.handle("capture:check-permission", async () => {
    try {
      // Clear cache to get fresh permission status
      captureService.clearPermissionCache();
      const hasPermission =
        await captureService.checkScreenRecordingPermission();
      return { success: true, data: hasPermission };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("capture:get-windows", async () => {
    try {
      const windows = await captureService.getAvailableWindows();
      return { success: true, data: windows };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("capture:get-displays", async () => {
    try {
      const displays = captureService.getAvailableDisplays();
      return { success: true, data: displays };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("capture:all-screens", async () => {
    try {
      const result = await captureService.captureAllScreens();
      return {
        success: true,
        data: { buffer: Array.from(result.buffer), dataUrl: result.dataUrl },
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("capture:specific-screen", async (_event, { displayId }) => {
    try {
      const result = await captureService.captureSpecificScreen(displayId);
      return {
        success: true,
        data: { buffer: Array.from(result.buffer), dataUrl: result.dataUrl },
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Default capture screen preference
  ipcMain.handle("capture:get-default-screen", () => {
    try {
      const id = captureScreenSettings.getDefaultScreenId();
      return { success: true, data: id };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipcMain.handle(
    "capture:set-default-screen",
    (_event, { displayId }: { displayId: number }) => {
      try {
        captureScreenSettings.setDefaultScreenId(displayId);
        return { success: true };
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    }
  );

  ipcMain.handle("capture:clear-default-screen", () => {
    try {
      captureScreenSettings.clearDefaultScreenId();
      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  // Home screen preferences (view mode, sort, filter, last active workspace)
  ipcMain.handle("home-prefs:get", () => {
    try {
      return { success: true, data: homeScreenSettings.get() };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipcMain.handle(
    "home-prefs:set",
    (_event, { patch }: { patch: Partial<HomeScreenPrefs> }) => {
      try {
        const next = homeScreenSettings.update(patch);
        return { success: true, data: next };
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    }
  );

  // Handle window selection from overlay
  ipcMain.handle("capture:select-window", async (_event, { windowId }) => {
    try {
      captureOverlayService.close();

      // Wait a bit for overlay to close
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Capture the selected window
      const result = await captureService.captureScreenshot({
        mode: "window",
        windowId,
      });

      // Navigate to annotate page using client-side navigation (preserves app state)
      restoreMainWindowAfterCapture();
      mainWindow?.focus();
      deliverCapture(result.dataUrl, "window", windowId);

      return { success: true, data: result };
    } catch (error) {
      log.error("[Window Capture] Error:", error);
      // Show main window even on error
      restoreMainWindowAfterCapture();
      mainWindow?.focus();
      showScreenshotError(error);
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // The window picker fetches its data once mounted, so it cannot miss it
  ipcMain.handle("capture:get-window-picker", () => {
    const data = captureOverlayService.getPickerData();
    return data
      ? { success: true, data }
      : { success: false, error: "No window picker is open" };
  });

  // Handle cancel from either capture overlay
  ipcMain.handle("capture:cancel-window-select", () => {
    cancelCaptureOverlay();
    return { success: true };
  });

  ipcMain.handle("capture:save", async (_event, { issueId, buffer }) => {
    try {
      const filePath = await captureService.saveScreenshot(
        issueId,
        Buffer.from(buffer)
      );
      const thumbnailPath = await captureService.createThumbnail(
        Buffer.from(buffer),
        issueId
      );
      return { success: true, data: { filePath, thumbnailPath } };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Copy bug report to clipboard by snap ID (snap must already be in local store)
  ipcMain.handle("clipboard:paste-bug", async (_event, { snapId }) => {
    try {
      const snap = issueService.getSnapById(snapId);
      if (!snap) {
        return { success: false, error: "Snap not found" };
      }

      await clipboardService.copyBugReport(snap);
      return { success: true, synced: !!snap.cloudFileUrl };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("[Clipboard] Paste bug error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Copy bug report to clipboard from raw snap data (no store lookup required)
  ipcMain.handle(
    "clipboard:copy-bug-data",
    async (
      _event,
      { title, description, cloudFileUrl, type, filePath, syncedTo }
    ) => {
      try {
        await clipboardService.copyBugReport({
          id: "temp",
          title,
          description,
          cloudFileUrl,
          type,
          filePath,
          syncedTo,
        });
        return { success: true, synced: !!cloudFileUrl };
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : "An unexpected error occurred";
        log.error("[Clipboard] Copy bug data error:", error);
        return { success: false, error: errorMessage };
      }
    }
  );

  ipcMain.handle("capture:get-pending", async () => {
    const data = pendingCapture.take();
    if (data) return { success: true, data };
    return { success: false, error: "No pending screenshot" };
  });

  // Connector handlers
  ipcMain.handle("connector:list", async (_event, { workspaceId }) => {
    try {
      const connectors = await connectorService.getConnectors(workspaceId);
      return { success: true, data: connectors.map(withoutSecrets) };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle(
    "connector:add",
    async (_event, { workspaceId, ...connector }) => {
      try {
        if (connector.type === "zoho") requireZohoApp();
        // Tokens come from the sign-in that main holds, never the renderer.
        const tokens =
          connector.type === "github"
            ? pendingGitHubTokens
            : pendingZohoTokens && {
                accessToken: pendingZohoTokens.accessToken,
                refreshToken: pendingZohoTokens.refreshToken,
                apiDomain: pendingZohoTokens.apiDomain,
                accountsServer: pendingZohoTokens.accountsServer,
              };
        if (!tokens) {
          throw new Error(
            `Sign in to ${connector.type === "github" ? "GitHub" : "Zoho"} first.`
          );
        }
        const newConnector = await connectorService.addConnector(
          requireUserId(),
          workspaceId,
          { ...connector, config: { ...connector.config, ...tokens } }
        );
        if (connector.type === "github") pendingGitHubTokens = null;
        else pendingZohoTokens = null;

        return { success: true, data: withoutSecrets(newConnector) };
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : "An unexpected error occurred";
        log.error("IPC Handler error:", error);
        return { success: false, error: errorMessage };
      }
    }
  );

  ipcMain.handle("connector:update", async (_event, { id, updates }) => {
    try {
      const connector = await connectorService.updateConnector(id, updates);
      return { success: true, data: withoutSecrets(connector) };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  ipcMain.handle("connector:delete", async (_event, { id }) => {
    try {
      await connectorService.deleteConnector(id);
      return { success: true };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Sync handler - GitHub
  ipcMain.handle("sync:issue", async (_event, { issueId, connectorId }) => {
    try {
      const issue = issueService.getIssueById(issueId);
      if (!issue) {
        throw new Error("Issue not found");
      }

      const connector = await connectorService.getConnectorById(connectorId);
      if (!connector || connector.type !== "github" || !connector.enabled) {
        throw new Error("GitHub connector not found or disabled");
      }

      await issueService.updateSyncStatus(issueId, "syncing");

      const result = await trackerSyncService.syncToGitHub(issueId, connector);

      return { success: true, data: result };
    } catch (error) {
      await markTrackerSyncFailed(issueId);
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Sync handler - Zoho
  ipcMain.handle(
    "sync:issue-zoho",
    async (_event, { issueId, connectorId }) => {
      try {
        requireZohoApp();
        const issue = issueService.getIssueById(issueId);
        if (!issue) {
          throw new Error("Issue not found");
        }

        const connector = await connectorService.getConnectorById(connectorId);
        if (!connector || connector.type !== "zoho" || !connector.enabled) {
          throw new Error("Zoho connector not found or disabled");
        }

        await issueService.updateSyncStatus(issueId, "syncing");

        const result = await trackerSyncService.syncToZoho(issueId, connector);

        return { success: true, data: result };
      } catch (error) {
        await markTrackerSyncFailed(issueId);
        const errorMessage =
          error instanceof Error
            ? error.message
            : "An unexpected error occurred";
        log.error("IPC Handler error:", error);
        return { success: false, error: errorMessage };
      }
    }
  );

  // Validate GitHub connector
  ipcMain.handle(
    "connector:validate-github",
    async (_event, { accessToken, owner, repo }) => {
      try {
        const isValid = await connectorService.validateGitHubConnector(
          accessToken,
          owner,
          repo
        );
        return { success: true, data: { isValid } };
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : "An unexpected error occurred";
        log.error("IPC Handler error:", error);
        return { success: false, error: errorMessage };
      }
    }
  );

  // Validate Zoho connector
  ipcMain.handle(
    "connector:validate-zoho",
    async (_event, { accessToken, portalId }) => {
      try {
        const isValid = await connectorService.validateZohoConnector(
          accessToken,
          portalId
        );
        return { success: true, data: { isValid } };
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : "An unexpected error occurred";
        log.error("IPC Handler error:", error);
        return { success: false, error: errorMessage };
      }
    }
  );

  ipcMain.handle("app:feature-flags", () => ({
    zoho: zohoService.isConfigured,
    githubSignIn: githubService.canSignIn,
    agents: agentService.isEnabled,
  }));

  // Agents (behind the SNAPFLOW_AGENTS flag): the user's installed Claude Code.
  ipcMain.handle("agent:status", async (_, args?: { refresh?: unknown }) => {
    try {
      const data = await agentService.status(args?.refresh === true);
      return { success: true, data };
    } catch (error) {
      return fail("Claude Code status", error);
    }
  });

  // The file is picked here, in the main process; the renderer never sends a path to run.
  ipcMain.handle("agent:choose-claude-path", async (event) => {
    try {
      agentService.ensureEnabled();
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options: OpenDialogOptions = {
        title: "Choose the Claude Code program",
        properties: ["openFile", "noResolveAliases", "showHiddenFiles"],
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, options)
        : await dialog.showOpenDialog(options);
      if (picked.canceled || picked.filePaths.length === 0) {
        return { success: true, data: await agentService.status() };
      }
      const data = await agentService.useClaudePath(picked.filePaths[0]);
      return { success: true, data };
    } catch (error) {
      return fail("Choose Claude Code", error);
    }
  });

  ipcMain.handle("agent:find-claude-automatically", async () => {
    try {
      const data = await agentService.useClaudePath(null);
      return { success: true, data };
    } catch (error) {
      return fail("Find Claude Code", error);
    }
  });

  // Started only by the user, from a Snap; the renderer names the Snap, never a file.
  ipcMain.handle("agent:analyze", async (_, args) => {
    try {
      const data = await analysisService.analyze(
        args?.snapId,
        args?.workspaceId
      );
      return { success: true, data };
    } catch (error) {
      return fail("Analyse snap", error);
    }
  });

  ipcMain.handle("agent:list-analyses", async (_, args) => {
    try {
      const data = analysisService.list(args?.snapId, args?.workspaceId);
      return { success: true, data };
    } catch (error) {
      return fail("List analyses", error);
    }
  });

  ipcMain.handle("agent:cancel-analysis", async (_, args) => {
    try {
      analysisService.cancel(args?.snapId, args?.workspaceId);
      return { success: true };
    } catch (error) {
      return fail("Stop analysis", error);
    }
  });

  // Code Sources (behind the SNAPFLOW_AGENTS flag): the code of a workspace.
  codeSourceService.onProgress((progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("source:progress", progress);
    }
  });

  ipcMain.handle("source:list", async (_event, { workspaceId }) => {
    try {
      return { success: true, data: codeSourceService.list(workspaceId) };
    } catch (error) {
      return fail("List code sources", error);
    }
  });

  // The folder is picked here, in the main process; the renderer never sends a path.
  ipcMain.handle("source:add-folder", async (event, { workspaceId }) => {
    try {
      codeSourceService.ensureEnabled();
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options: OpenDialogOptions = {
        title: "Choose a folder with code",
        buttonLabel: "Add folder",
        properties: ["openDirectory"],
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, options)
        : await dialog.showOpenDialog(options);
      if (picked.canceled || picked.filePaths.length === 0) {
        return { success: true, data: null };
      }
      const data = await codeSourceService.addFolder(
        workspaceId,
        picked.filePaths[0]
      );
      return { success: true, data };
    } catch (error) {
      return fail("Add code source", error);
    }
  });

  ipcMain.handle(
    "source:update",
    async (_event, { workspaceId, sourceId, updates }) => {
      try {
        const data = codeSourceService.update(workspaceId, sourceId, updates);
        return { success: true, data };
      } catch (error) {
        return fail("Update code source", error);
      }
    }
  );

  ipcMain.handle("source:remove", async (_event, { workspaceId, sourceId }) => {
    try {
      codeSourceService.remove(workspaceId, sourceId);
      return { success: true };
    } catch (error) {
      return fail("Remove code source", error);
    }
  });

  ipcMain.handle("source:setup", async (_event, { workspaceId, sourceId }) => {
    try {
      const data = await codeSourceService.setup(workspaceId, sourceId);
      return { success: true, data };
    } catch (error) {
      return fail("Set up code source", error);
    }
  });

  ipcMain.handle(
    "source:refresh",
    async (_event, { workspaceId, sourceId }) => {
      try {
        const data = await codeSourceService.refresh(workspaceId, sourceId);
        return { success: true, data };
      } catch (error) {
        return fail("Refresh code source", error);
      }
    }
  );

  // The user's own Zoho app details, kept encrypted on this computer.
  ipcMain.handle("connector:get-zoho-app", () => {
    try {
      const app = trackerApps.getZoho();
      return {
        success: true,
        data: { configured: !!app, clientId: app?.clientId ?? "" },
      };
    } catch (error) {
      return fail("Get Zoho app", error);
    }
  });

  ipcMain.handle(
    "connector:set-zoho-app",
    (
      _event,
      { clientId, clientSecret }: { clientId: string; clientSecret: string }
    ) => {
      try {
        trackerApps.setZoho({ clientId, clientSecret });
        return { success: true };
      } catch (error) {
        return fail("Set Zoho app", error);
      }
    }
  );

  ipcMain.handle("connector:clear-zoho-app", () => {
    try {
      trackerApps.clearZoho();
      return { success: true };
    } catch (error) {
      return fail("Clear Zoho app", error);
    }
  });

  // Zoho OAuth Sign In
  ipcMain.handle("connector:zoho-signin", async () => {
    try {
      requireZohoApp();
      await oauthCallbackServer.ensureListening();
      const url = zohoService.getAuthUrl(oauthStates.issue("zoho"));
      await shell.openExternal(url);
      return { success: true };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("[Zoho OAuth] ✗ IPC Handler error:", error);
      log.error("[Zoho OAuth] Error message:", errorMessage);
      return { success: false, error: errorMessage };
    }
  });

  // Get Zoho Portals
  ipcMain.handle("connector:get-zoho-portals", async () => {
    try {
      if (!pendingZohoTokens) {
        return {
          success: false,
          error: "No pending Zoho authorization. Please sign in first.",
        };
      }

      // Configure Zoho service with region info before making API calls
      if (pendingZohoTokens.accountsServer || pendingZohoTokens.apiDomain) {
        const accountsServerUrl =
          pendingZohoTokens.accountsServer ||
          `https://accounts.${pendingZohoTokens.apiDomain}`;
        zohoService.setAccountsServer(
          accountsServerUrl,
          pendingZohoTokens.apiDomain
        );
      }

      const portals = await zohoService.getPortals(
        pendingZohoTokens.accessToken
      );
      return { success: true, data: portals };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("[Zoho Portals] IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Get Zoho Projects for a Portal
  ipcMain.handle(
    "connector:get-zoho-projects",
    async (_event, { portalId }) => {
      try {
        if (!pendingZohoTokens) {
          return {
            success: false,
            error: "No pending Zoho authorization. Please sign in first.",
          };
        }

        // Configure Zoho service with region info before making API calls
        if (pendingZohoTokens.accountsServer || pendingZohoTokens.apiDomain) {
          const accountsServerUrl =
            pendingZohoTokens.accountsServer ||
            `https://accounts.${pendingZohoTokens.apiDomain}`;
          zohoService.setAccountsServer(
            accountsServerUrl,
            pendingZohoTokens.apiDomain
          );
        }

        const projects = await zohoService.getProjects(
          pendingZohoTokens.accessToken,
          portalId
        );
        return { success: true, data: projects };
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : "An unexpected error occurred";
        log.error("[Zoho Projects] IPC Handler error:", error);
        return { success: false, error: errorMessage };
      }
    }
  );

  // GitHub sign-in with the device flow: the user enters the returned code
  // on GitHub; "github-oauth-success" follows once they approve it.
  ipcMain.handle("connector:github-signin", async () => {
    try {
      requireSecureStorage();
      const attempt = ++githubSignInAttempt;
      const code = await githubService.startDeviceFlow();
      await openWebLink(code.verificationUri);
      githubService
        .waitForDeviceToken(code, () => attempt !== githubSignInAttempt)
        .then((accessToken) => {
          if (attempt !== githubSignInAttempt) return;
          pendingGitHubTokens = { accessToken };
          mainWindow?.webContents.send("github-oauth-success");
        })
        .catch((error) => {
          if (attempt !== githubSignInAttempt) return;
          log.warn("[GitHub] Device sign-in failed:", error.message);
          mainWindow?.webContents.send("github-oauth-error", error.message);
        });
      return {
        success: true,
        data: {
          userCode: code.userCode,
          verificationUri: code.verificationUri,
        },
      };
    } catch (error) {
      return fail("GitHub sign-in", error);
    }
  });

  // A token the user pasted instead of signing in.
  ipcMain.handle("connector:github-use-token", async (_event, { token }) => {
    try {
      const accessToken = typeof token === "string" ? token.trim() : "";
      if (!accessToken) throw new Error("Paste a GitHub token first");
      requireSecureStorage();
      const user = await githubService.getCurrentUser(accessToken);
      githubSignInAttempt++;
      pendingGitHubTokens = { accessToken };
      return { success: true, data: user };
    } catch (error) {
      return fail("GitHub token", error);
    }
  });

  // Get GitHub Repositories
  ipcMain.handle("connector:get-github-repos", async () => {
    try {
      if (!pendingGitHubTokens) {
        return {
          success: false,
          error: "No pending GitHub authorization. Please sign in first.",
        };
      }

      const repos = await githubService.getRepositories(
        pendingGitHubTokens.accessToken
      );
      return { success: true, data: repos };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("[GitHub Repositories] IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // Get GitHub Current User
  ipcMain.handle("connector:get-github-user", async () => {
    try {
      if (!pendingGitHubTokens) {
        return {
          success: false,
          error: "No pending GitHub authorization. Please sign in first.",
        };
      }

      const user = await githubService.getCurrentUser(
        pendingGitHubTokens.accessToken
      );
      return { success: true, data: user };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("[GitHub User] IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });

  // File access handler
  ipcMain.handle("file:read-image", async (_event, { filePath }) => {
    try {
      // Validate file path
      if (!filePath || typeof filePath !== "string") {
        log.error("[File] Invalid file path provided:", filePath);
        return { success: false, error: `Invalid file path: ${filePath}` };
      }

      const dataUrl = readLibraryFileAsDataUrl(filePath);

      return { success: true, data: dataUrl };
    } catch (error) {
      log.warn("[File] Error reading image:", filePath, error);
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      return {
        success: false,
        error: `Failed to read file ${filePath}: ${errorMessage}`,
      };
    }
  });

  // App control handlers
  ipcMain.handle("app:quit", () => {
    isQuitting = true;
    if (mainWindow && mainWindow.setQuitting) {
      mainWindow.setQuitting(true);
    }
    app.quit();
  });

  ipcMain.handle("app:show-window", async () => {
    await showMainWindow();
  });

  ipcMain.handle("app:hide-window", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  });

  // Utility handler - Open external URL in default browser
  ipcMain.handle("util:open-external", async (_event, { url }) => {
    try {
      if (!url) {
        throw new Error("URL is required");
      }
      await openWebLink(url);
      return { success: true };
    } catch (error) {
      log.error("[Util] Failed to open external URL:", url, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to open URL",
      };
    }
  });

  // Window control handlers
  ipcMain.handle("window:close", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      isQuitting = true;
      if (mainWindow.setQuitting) {
        mainWindow.setQuitting(true);
      }
      mainWindow.close();
    }
  });

  ipcMain.handle("window:minimize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize();
    }
  });

  ipcMain.handle("window:maximize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
    }
  });

  ipcMain.handle("window:is-maximized", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      return mainWindow.isMaximized();
    }
    return false;
  });

  // Update handlers
  ipcMain.handle("update:check", async () => {
    try {
      const result = await updaterService.checkForUpdates();
      const info = updaterService.getUpdateInfo();
      return {
        success: true,
        data: {
          updateAvailable: !!result?.updateInfo?.version,
          version: result?.updateInfo?.version,
          currentVersion: info.currentVersion,
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return { success: false, error: message };
    }
  });

  ipcMain.handle("update:check-manual", async () => {
    try {
      const result = await updaterService.checkForUpdates();
      const info = updaterService.getUpdateInfo();
      return {
        success: true,
        data: {
          updateAvailable: !!result?.updateInfo?.version,
          version: result?.updateInfo?.version,
          currentVersion: info.currentVersion,
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return { success: false, error: message };
    }
  });

  ipcMain.handle("update:download", async () => {
    try {
      await updaterService.downloadUpdate();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return { success: false, error: message };
    }
  });

  ipcMain.handle("update:install", async () => {
    try {
      updaterService.quitAndInstall();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return { success: false, error: message };
    }
  });

  ipcMain.handle("update:get-info", async () => {
    try {
      const info = updaterService.getUpdateInfo();
      return { success: true, data: info };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return { success: false, error: message };
    }
  });

  // Debug handler to test screen capture directly
  // ------------------------------------------------------------------
  // Debug Collector — Collection Layer IPC handlers
  // ------------------------------------------------------------------

  ipcMain.handle("collector:start-session", () => {
    if (pendingSession)
      return { success: false, error: UNSAVED_SESSION_MESSAGE };
    try {
      const session = debugCollector.startSession();
      syncGlobalShortcuts();
      return { success: true, data: session };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipcMain.handle("collector:stop-session", () => {
    try {
      const session = debugCollector.stopSession();
      syncGlobalShortcuts();
      return { success: true, data: session };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipcMain.handle("collector:capture-snapshot", async () => {
    try {
      const result = await debugCollector.captureSnapshot();
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipcMain.handle("collector:capture-screenshot", async () => {
    try {
      const screenshot = await debugCollector.captureScreenshot();
      return { success: true, data: screenshot };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipcMain.handle("collector:get-timeline", () => {
    try {
      const timeline = debugCollector.getSessionTimeline();
      return { success: true, data: timeline };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipcMain.handle("collector:get-session", () => {
    try {
      const session = debugCollector.getActiveSession();
      return { success: true, data: session };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  // Session HUD: take screenshot during active session (called from HUD button)
  ipcMain.handle("session:take-screenshot", async () => {
    try {
      const active = debugCollector.getActiveSession();
      if (!active) return { success: false, error: "No active session" };
      // force=true bypasses debounce and fingerprint dedup — manual snaps
      // from the HUD should always produce a new screenshot entry.
      const shot = await debugCollector.captureScreenshot(true, true);
      return { success: true, data: shot };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  // Session HUD: stop session (called from HUD stop button)
  ipcMain.handle("session:stop", () => {
    try {
      handleCaptureSessionToggle();
      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  // Session annotate page: fetch the finished session data
  ipcMain.handle("session:get-pending", () => {
    return { success: true, data: pendingSession };
  });

  ipcMain.handle("session:discard", async () => {
    try {
      const session = pendingSession;
      pendingSession = null;
      if (session) await pendingSessionStore.discard(session);
      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  // Session annotate page: save session as a snap
  ipcMain.handle(
    "session:save-snap",
    async (_event, { title, description, workspaceId, note }) => {
      try {
        if (!pendingSession) {
          return { success: false, error: "No pending session" };
        }

        const userId = requireUserId();
        const context = await captureContextService.forSession(
          pendingSession,
          note
        );

        const snap = await issueService.createSessionSnap(
          userId,
          title,
          {
            sessionId: pendingSession.id,
            duration:
              (pendingSession.end_time ?? Date.now()) -
              pendingSession.start_time,
            screenshotCount: pendingSession.screenshots.length,
            eventCount: pendingSession.events.length,
            screenshotPaths: pendingSession.screenshots.map(
              (s: { file_path: string }) => s.file_path
            ),
            timeline: pendingSession.timeline,
            windowContexts: pendingSession.screenshots
              .map(
                (s: {
                  windowMeta?: {
                    appName: string;
                    windowTitle: string;
                    url?: string;
                  };
                }) => s.windowMeta
              )
              .filter(
                (
                  m: unknown
                ): m is {
                  appName: string;
                  windowTitle: string;
                  url?: string;
                } => !!m
              ),
          },
          description,
          workspaceId,
          context
        );

        pendingSession = null;
        pendingSessionStore.clear();

        return { success: true, data: snap };
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    }
  );

  ipcMain.handle("debug:test-capture", async () => {
    try {
      const hasPermission =
        await captureService.checkScreenRecordingPermission();

      if (hasPermission) {
        const result = await captureService.captureScreenshot({
          mode: "fullscreen",
        });
        return {
          success: true,
          data: {
            hasPermission,
            bufferSize: result.buffer.length,
            dataUrlLength: result.dataUrl.length,
          },
        };
      } else {
        return { success: false, error: "No screen recording permission" };
      }
    } catch (error) {
      log.error("[Debug] Test capture failed:", error);
      const errorMessage =
        error instanceof Error ? error.message : "An unexpected error occurred";
      log.error("IPC Handler error:", error);
      return { success: false, error: errorMessage };
    }
  });
}

// Handle quit events properly
if (app && app.on) {
  // Set isQuitting flag before quit begins (handles CMD+Q, dock quit, etc.)
  app.on("before-quit", () => {
    isQuitting = true;
    analysisService.cancelAll();
    agentService.stopAll();
    // A session still recording is kept for review at the next launch.
    if (debugCollector.getActiveSession()) {
      try {
        let timeline: unknown[] = [];
        try {
          timeline = debugCollector.getSessionTimeline();
        } catch {
          // timeline is best-effort
        }
        const session = debugCollector.stopSession();
        if (session.screenshots.length > 0) {
          pendingSessionStore.save(sessionForReview(session, timeline));
        }
      } catch (err) {
        log.error("[Session] Could not keep the active session:", err);
      }
    }
    // Also notify the main window that we're quitting
    if (mainWindow && mainWindow.setQuitting) {
      mainWindow.setQuitting(true);
    }
  });

  // Handle activate event (macOS) - show window when clicking dock icon
  app.on("activate", async () => {
    if (!hasStartedMainWindow) return;
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) {
      await showMainWindow();
    }
  });
}
