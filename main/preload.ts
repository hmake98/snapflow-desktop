import { contextBridge, ipcRenderer, IpcRendererEvent } from "electron";
import type {
  AccountState,
  CodeSourceProgress,
  CodeSourceUpdates,
} from "../renderer/types";

// Channels the window may use directly; everything else goes through a
// named method on `api` below.
const SEND_CHANNELS = ["route:change"];
const LISTEN_CHANNELS = ["session:status"];

function allow(channels: string[], channel: string) {
  if (!channels.includes(channel)) {
    throw new Error(`IPC channel not allowed: ${channel}`);
  }
}

const handler = {
  send(channel: string, value: unknown) {
    allow(SEND_CHANNELS, channel);
    ipcRenderer.send(channel, value);
  },
  on(channel: string, callback: (...args: unknown[]) => void) {
    allow(LISTEN_CHANNELS, channel);
    const subscription = (_event: IpcRendererEvent, ...args: unknown[]) =>
      callback(...args);
    ipcRenderer.on(channel, subscription);

    return () => {
      ipcRenderer.removeListener(channel, subscription);
    };
  },
};

// Expose API methods
const api = {
  // Account methods — sign-in, when this build has an account server
  getAccount: () => ipcRenderer.invoke("account:get"),
  signUp: (name: string, email: string, password: string) =>
    ipcRenderer.invoke("account:sign-up", { name, email, password }),
  signIn: (email: string, password: string) =>
    ipcRenderer.invoke("account:sign-in", { email, password }),
  signInWithGitHub: () => ipcRenderer.invoke("account:github-sign-in"),
  resendVerification: () => ipcRenderer.invoke("account:resend-verification"),
  refreshAccount: () => ipcRenderer.invoke("account:refresh"),
  requestPasswordReset: (email: string) =>
    ipcRenderer.invoke("account:request-password-reset", { email }),
  resetPassword: (password: string) =>
    ipcRenderer.invoke("account:reset-password", { password }),
  signOut: () => ipcRenderer.invoke("account:sign-out"),
  onAccountChanged: (callback: (account: AccountState) => void) => {
    const sub = (_: IpcRendererEvent, account: AccountState) =>
      callback(account);
    ipcRenderer.on("account:changed", sub);
    return () => {
      ipcRenderer.removeListener("account:changed", sub);
    };
  },
  onAccountError: (callback: (message: string) => void) => {
    const sub = (_: IpcRendererEvent, message: string) => callback(message);
    ipcRenderer.on("account:error", sub);
    return () => {
      ipcRenderer.removeListener("account:error", sub);
    };
  },

  // Profile methods — the local person using SnapFlow
  getUser: () => ipcRenderer.invoke("user:get"),
  updateUser: (_userId: string, updates: { name?: string; email?: string }) =>
    ipcRenderer.invoke("user:update", { updates }),
  uploadAvatar: (
    _userId: string,
    fileData: number[],
    mimeType: string,
    _extension: string
  ) => ipcRenderer.invoke("user:upload-avatar", { fileData, mimeType }),
  removeAvatar: (_userId: string) => ipcRenderer.invoke("user:remove-avatar"),
  isSessionInitialized: () => ipcRenderer.invoke("session:is-initialized"),

  // Tenant methods
  createTenant: (name: string, description?: string) =>
    ipcRenderer.invoke("tenant:create", { name, description }),
  getUserTenant: () => ipcRenderer.invoke("tenant:get"),
  updateTenant: (tenantId: string, name?: string, description?: string) =>
    ipcRenderer.invoke("tenant:update", { tenantId, name, description }),

  // Workspace methods
  setActiveWorkspace: (workspaceId: string) =>
    ipcRenderer.invoke("workspace:set-active", { workspaceId }),
  getActiveWorkspaceId: () => ipcRenderer.invoke("workspace:get-active"),
  createWorkspace: (tenantId: string, name: string, description?: string) =>
    ipcRenderer.invoke("workspace:create", { tenantId, name, description }),
  listWorkspaces: (tenantId: string) =>
    ipcRenderer.invoke("workspace:list", { tenantId }),
  updateWorkspace: (workspaceId: string, name?: string, description?: string) =>
    ipcRenderer.invoke("workspace:update", { workspaceId, name, description }),
  deleteWorkspace: (workspaceId: string) =>
    ipcRenderer.invoke("workspace:delete", { workspaceId }),
  getUserWorkspaces: () => ipcRenderer.invoke("workspace:get-user-workspaces"),

  // Onboarding
  getOnboardingStatus: () => ipcRenderer.invoke("onboarding:get-status"),
  setOnboardingStep: (step: number) =>
    ipcRenderer.invoke("onboarding:set-step", { step }),
  completeOnboarding: () => ipcRenderer.invoke("onboarding:complete"),

  // Issue methods
  createIssue: (
    userId: string,
    title: string,
    type: "screenshot",
    filePath: string,
    description?: string,
    thumbnailPath?: string,
    workspaceId?: string,
    capture?: {
      /** The ID the capture arrived with, linking it to what was on screen. */
      captureId?: number;
      /** Annotations as data, in pixels of the saved image. */
      annotations?: {
        kind: "arrow" | "box" | "text" | "other";
        bounds: { x: number; y: number; width: number; height: number };
        text?: string;
      }[];
      /** What should happen instead. */
      note?: string;
    }
  ) =>
    ipcRenderer.invoke("issue:create", {
      userId,
      title,
      type,
      filePath,
      description,
      thumbnailPath,
      workspaceId,
      captureId: capture?.captureId,
      annotations: capture?.annotations,
      note: capture?.note,
    }),
  listIssues: (userId: string, workspaceId?: string) =>
    ipcRenderer.invoke("issue:list", { userId, workspaceId }),
  updateIssue: (issueId: string, updates: Record<string, unknown>) =>
    ipcRenderer.invoke("issue:update", { issueId, updates }),
  deleteIssue: (issueId: string) =>
    ipcRenderer.invoke("issue:delete", { issueId }),
  deleteFromTracker: (
    links: {
      platform: string;
      externalId: string;
      url?: string;
      connectorId?: string;
    }[]
  ) => ipcRenderer.invoke("issue:delete-from-tracker", { links }),

  // Capture methods - Core functions
  captureFullScreen: () => ipcRenderer.invoke("capture:full-screen"),
  captureActiveWindow: () => ipcRenderer.invoke("capture:active-window"),
  captureSelectedRegion: (bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => ipcRenderer.invoke("capture:selected-region", { bounds }),
  captureAllScreens: () => ipcRenderer.invoke("capture:all-screens"),
  captureSpecificScreen: (displayId: number) =>
    ipcRenderer.invoke("capture:specific-screen", { displayId }),
  getAvailableDisplays: () => ipcRenderer.invoke("capture:get-displays"),
  getDefaultCaptureScreen: () =>
    ipcRenderer.invoke("capture:get-default-screen"),
  setDefaultCaptureScreen: (displayId: number) =>
    ipcRenderer.invoke("capture:set-default-screen", { displayId }),
  clearDefaultCaptureScreen: () =>
    ipcRenderer.invoke("capture:clear-default-screen"),

  // Home screen preferences
  getHomePrefs: () => ipcRenderer.invoke("home-prefs:get"),
  setHomePrefs: (patch: {
    viewMode?: "grid" | "list";
    sortBy?: "date" | "name";
    sortOrder?: "asc" | "desc";
    typeFilter?: "all" | "screenshot" | "session";
    statusFilter?: "all" | "github" | "zoho";
    activeWorkspaceId?: string | null;
  }) => ipcRenderer.invoke("home-prefs:set", { patch }),

  // Legacy capture methods
  captureScreenshot: (options: {
    mode: "fullscreen" | "window" | "region";
    windowId?: string;
    bounds?: { x: number; y: number; width: number; height: number };
    /** CSS size of the overlay page that `bounds` was drawn on. */
    viewport?: { width: number; height: number };
  }) => ipcRenderer.invoke("capture:screenshot", options),
  checkCapturePermission: () => ipcRenderer.invoke("capture:check-permission"),
  getAvailableWindows: () => ipcRenderer.invoke("capture:get-windows"),
  saveCapture: (issueId: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("capture:save", { issueId, buffer }),
  getPendingScreenshot: () => ipcRenderer.invoke("capture:get-pending"),
  getWindowPicker: () => ipcRenderer.invoke("capture:get-window-picker"),
  selectWindow: (windowId: string) =>
    ipcRenderer.invoke("capture:select-window", { windowId }),
  cancelWindowSelect: () => ipcRenderer.invoke("capture:cancel-window-select"),

  // Clipboard methods
  pasteBug: (snapId: string) =>
    ipcRenderer.invoke("clipboard:paste-bug", { snapId }),
  copyBugData: (data: {
    title: string;
    description?: string;
    cloudFileUrl?: string;
    type?: string;
    filePath?: string;
    syncedTo?: {
      platform: string;
      externalId: string;
      url?: string;
      connectorId?: string;
    }[];
  }) => ipcRenderer.invoke("clipboard:copy-bug-data", data),

  // Connector methods
  listConnectors: (workspaceId: string) =>
    ipcRenderer.invoke("connector:list", { workspaceId }),
  addConnector: (workspaceId: string, connector: Record<string, unknown>) =>
    ipcRenderer.invoke("connector:add", { workspaceId, ...connector }),
  updateConnector: (id: string, updates: Record<string, unknown>) =>
    ipcRenderer.invoke("connector:update", { id, updates }),
  deleteConnector: (id: string) =>
    ipcRenderer.invoke("connector:delete", { id }),
  validateZohoConnector: (accessToken: string, portalId: string) =>
    ipcRenderer.invoke("connector:validate-zoho", { accessToken, portalId }),
  getFeatureFlags: () => ipcRenderer.invoke("app:feature-flags"),

  // Agents, off unless SNAPFLOW_AGENTS=1: the user's installed Claude Code
  getClaudeStatus: (refresh = false) =>
    ipcRenderer.invoke("agent:status", { refresh }),
  chooseClaudePath: () => ipcRenderer.invoke("agent:choose-claude-path"),
  findClaudeAutomatically: () =>
    ipcRenderer.invoke("agent:find-claude-automatically"),
  analyzeSnap: (snapId: string, workspaceId: string) =>
    ipcRenderer.invoke("agent:analyze", { snapId, workspaceId }),
  listAnalyses: (snapId: string, workspaceId: string) =>
    ipcRenderer.invoke("agent:list-analyses", { snapId, workspaceId }),
  cancelAnalysis: (snapId: string, workspaceId: string) =>
    ipcRenderer.invoke("agent:cancel-analysis", { snapId, workspaceId }),
  zohoSignIn: () => ipcRenderer.invoke("connector:zoho-signin"),
  getZohoPortals: () => ipcRenderer.invoke("connector:get-zoho-portals"),
  getZohoProjects: (portalId: string) =>
    ipcRenderer.invoke("connector:get-zoho-projects", { portalId }),
  getZohoApp: () => ipcRenderer.invoke("connector:get-zoho-app"),
  setZohoApp: (clientId: string, clientSecret: string) =>
    ipcRenderer.invoke("connector:set-zoho-app", { clientId, clientSecret }),
  clearZohoApp: () => ipcRenderer.invoke("connector:clear-zoho-app"),

  // Code Sources, off unless SNAPFLOW_AGENTS=1: the code of a workspace
  listCodeSources: (workspaceId: string) =>
    ipcRenderer.invoke("source:list", { workspaceId }),
  addCodeFolder: (workspaceId: string) =>
    ipcRenderer.invoke("source:add-folder", { workspaceId }),
  updateCodeSource: (
    workspaceId: string,
    sourceId: string,
    updates: CodeSourceUpdates
  ) => ipcRenderer.invoke("source:update", { workspaceId, sourceId, updates }),
  removeCodeSource: (workspaceId: string, sourceId: string) =>
    ipcRenderer.invoke("source:remove", { workspaceId, sourceId }),
  setUpCodeSource: (workspaceId: string, sourceId: string) =>
    ipcRenderer.invoke("source:setup", { workspaceId, sourceId }),
  refreshCodeSource: (workspaceId: string, sourceId: string) =>
    ipcRenderer.invoke("source:refresh", { workspaceId, sourceId }),
  onCodeSourceProgress: (callback: (progress: CodeSourceProgress) => void) => {
    const subscription = (
      _event: IpcRendererEvent,
      progress: CodeSourceProgress
    ) => callback(progress);
    ipcRenderer.on("source:progress", subscription);
    return () => {
      ipcRenderer.removeListener("source:progress", subscription);
    };
  },

  // GitHub connector sign-in: device flow, or a token the user pastes
  githubSignIn: () => ipcRenderer.invoke("connector:github-signin"),
  githubUseToken: (token: string) =>
    ipcRenderer.invoke("connector:github-use-token", { token }),
  getGitHubRepositories: () => ipcRenderer.invoke("connector:get-github-repos"),
  getGitHubUser: () => ipcRenderer.invoke("connector:get-github-user"),

  // Sync methods - GitHub
  syncIssue: (issueId: string, connectorId: string) =>
    ipcRenderer.invoke("sync:issue", { issueId, connectorId }),
  validateGitHubConnector: (accessToken: string, owner: string, repo: string) =>
    ipcRenderer.invoke("connector:validate-github", {
      accessToken,
      owner,
      repo,
    }),

  // Sync methods - Zoho
  syncIssueToZoho: (issueId: string, connectorId: string) =>
    ipcRenderer.invoke("sync:issue-zoho", { issueId, connectorId }),

  // File access
  readImageFile: (filePath: string) =>
    ipcRenderer.invoke("file:read-image", { filePath }),

  // App control
  quitApp: () => ipcRenderer.invoke("app:quit"),
  showWindow: () => ipcRenderer.invoke("app:show-window"),
  hideWindow: () => ipcRenderer.invoke("app:hide-window"),

  // Window control
  closeWindow: () => ipcRenderer.invoke("window:close"),
  minimizeWindow: () => ipcRenderer.invoke("window:minimize"),
  maximizeWindow: () => ipcRenderer.invoke("window:maximize"),
  isMaximized: () => ipcRenderer.invoke("window:is-maximized"),

  // Update methods
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  checkForUpdatesManual: () => ipcRenderer.invoke("update:check-manual"),
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  getUpdateInfo: () => ipcRenderer.invoke("update:get-info"),

  // Debug methods
  testCapture: () => ipcRenderer.invoke("debug:test-capture"),

  // Debug Collector — Collection Layer
  collectorStartSession: () => ipcRenderer.invoke("collector:start-session"),
  collectorStopSession: () => ipcRenderer.invoke("collector:stop-session"),
  collectorCaptureSnapshot: () =>
    ipcRenderer.invoke("collector:capture-snapshot"),
  collectorCaptureScreenshot: () =>
    ipcRenderer.invoke("collector:capture-screenshot"),
  collectorGetTimeline: () => ipcRenderer.invoke("collector:get-timeline"),
  collectorGetSession: () => ipcRenderer.invoke("collector:get-session"),
  onCollectorSessionStarted: (callback: () => void) => {
    const sub = () => callback();
    ipcRenderer.on("collector:session-started", sub);
    return () => ipcRenderer.removeListener("collector:session-started", sub);
  },
  onCollectorSessionStopped: (callback: (session: unknown) => void) => {
    const sub = (_: IpcRendererEvent, session: unknown) => callback(session);
    ipcRenderer.on("collector:session-stopped", sub);
    return () => ipcRenderer.removeListener("collector:session-stopped", sub);
  },

  // Session HUD + session annotate
  sessionTakeScreenshot: () => ipcRenderer.invoke("session:take-screenshot"),
  sessionStop: () => ipcRenderer.invoke("session:stop"),
  getPendingSession: () => ipcRenderer.invoke("session:get-pending"),
  discardSession: () => ipcRenderer.invoke("session:discard"),
  saveSessionSnap: (
    title: string,
    description?: string,
    workspaceId?: string,
    note?: string
  ) =>
    ipcRenderer.invoke("session:save-snap", {
      title,
      description,
      workspaceId,
      note,
    }),

  // Event listeners
  onScreenshotCaptured: (
    callback: (data: { id: number; dataUrl: string; mode: string }) => void
  ) => {
    const subscription = (
      _event: IpcRendererEvent,
      data: { id: number; dataUrl: string; mode: string }
    ) => callback(data);
    ipcRenderer.on("screenshot-captured", subscription);
    return () =>
      ipcRenderer.removeListener("screenshot-captured", subscription);
  },
  onNavigate: (callback: (route: string) => void) => {
    const subscription = (_event: IpcRendererEvent, route: string) =>
      callback(route);
    ipcRenderer.on("navigate", subscription);
    return () => ipcRenderer.removeListener("navigate", subscription);
  },
  onUpdateStatus: (
    callback: (status: { event: string; data?: unknown }) => void
  ) => {
    const subscription = (
      _event: IpcRendererEvent,
      status: { event: string; data?: unknown }
    ) => callback(status);
    ipcRenderer.on("update-status", subscription);
    return () => ipcRenderer.removeListener("update-status", subscription);
  },
  onZohoOAuthSuccess: (callback: () => void): (() => void) => {
    const subscription = () => callback();
    ipcRenderer.on("zoho-oauth-success", subscription);
    return () => ipcRenderer.removeListener("zoho-oauth-success", subscription);
  },
  onZohoOAuthError: (callback: (error: string) => void): (() => void) => {
    const subscription = (_event: IpcRendererEvent, error: string) =>
      callback(error);
    ipcRenderer.on("zoho-oauth-error", subscription);
    return () => ipcRenderer.removeListener("zoho-oauth-error", subscription);
  },
  onGitHubOAuthSuccess: (callback: () => void): (() => void) => {
    const subscription = () => callback();
    ipcRenderer.on("github-oauth-success", subscription);
    return () =>
      ipcRenderer.removeListener("github-oauth-success", subscription);
  },
  onGitHubOAuthError: (callback: (error: string) => void): (() => void) => {
    const subscription = (_event: IpcRendererEvent, error: string) =>
      callback(error);
    ipcRenderer.on("github-oauth-error", subscription);
    return () => ipcRenderer.removeListener("github-oauth-error", subscription);
  },

  // Display change events — fired automatically when monitors connect/disconnect
  onDisplaysChanged: (
    callback: (data: {
      displays: Array<{
        id: number;
        label: string;
        bounds: { x: number; y: number; width: number; height: number };
        scaleFactor: number;
        isPrimary: boolean;
      }>;
    }) => void
  ) => {
    const subscription = (_event: IpcRendererEvent, data: any) =>
      callback(data);
    ipcRenderer.on("displays:changed", subscription);
    return () => ipcRenderer.removeListener("displays:changed", subscription);
  },
  onDisplayDefaultCleared: (
    callback: (data: { removedDisplayId: number }) => void
  ) => {
    const subscription = (_event: IpcRendererEvent, data: any) =>
      callback(data);
    ipcRenderer.on("displays:default-cleared", subscription);
    return () =>
      ipcRenderer.removeListener("displays:default-cleared", subscription);
  },

  // Utility methods
  openExternalUrl: (url: string) =>
    ipcRenderer.invoke("util:open-external", { url }),
  // In-app toast — replaces the previous native OS notification.
  // Native notifications were too disruptive for routine confirmations
  // (e.g. "Saved", "Switched workspace"), so we dispatch a CustomEvent
  // that ToastHost (mounted in _app.tsx) renders as a non-modal toast.
  showNotification: (title: string, body?: string) => {
    try {
      window.dispatchEvent(
        // eslint-disable-next-line no-undef
        new CustomEvent("snapflow-toast", { detail: { title, body } })
      );
    } catch {
      // ignore — preload runs in renderer context, window should always exist
    }
    return Promise.resolve({ success: true });
  },
};

contextBridge.exposeInMainWorld("ipc", handler);
contextBridge.exposeInMainWorld("api", api);

export type IpcHandler = typeof handler;
export type API = typeof api;
