import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, args?: unknown) => Promise<any>;

const app = vi.hoisted(() => ({
  events: [] as string[],
  loaded: [] as string[],
  handlers: new Map<string, Handler>(),
  listeners: new Map<string, (...args: any[]) => unknown>(),
  sent: [] as unknown[][],
  shortcuts: new Set<string>(),
  trayMenu: [] as { label?: string; enabled?: boolean; click?: () => void }[],
  webContents: null as unknown,
  pendingSession: null as unknown,
  /** electron-store files by name, so a test can seed earlier data. */
  stores: new Map<string, Map<string, unknown>>(),
  snaps: [] as Record<string, unknown>[],
  zohoConfigured: true,
}));

const mocks = vi.hoisted(() => ({
  openExternal: vi.fn(),
  ensureListening: vi.fn(),
  saveHomePrefs: vi.fn(),
  startDeviceFlow: vi.fn(),
  waitForDeviceToken: vi.fn(),
  getCurrentUser: vi.fn(),
  addConnector: vi.fn(),
  getConnectors: vi.fn(),
  startSession: vi.fn(),
  showMessageBox: vi.fn(),
  showOpenDialog: vi.fn(),
  removeSavedAiKeys: vi.fn(),
  requireSecureStorage: vi.fn(),
}));

vi.mock("electron", () => {
  const noop = () => {};
  const globalShortcut = {
    register: (accelerator: string) => !!app.shortcuts.add(accelerator),
    unregister: (accelerator: string) => app.shortcuts.delete(accelerator),
    unregisterAll: noop,
  };
  return {
    globalShortcut,
    shell: { openExternal: mocks.openExternal },
    app: { getPath: (name: string) => `/tmp/snapflow-test/${name}` },
    default: {
      BrowserWindow: { fromWebContents: () => null },
      app: {
        whenReady: async () => {},
        requestSingleInstanceLock: () => true,
        setAsDefaultProtocolClient: noop,
        setPath: noop,
        getPath: () => "/tmp/snapflow-test",
        on: (name: string, listener: (...args: any[]) => unknown) =>
          app.listeners.set(name, listener),
        quit: noop,
      },
      ipcMain: {
        on: (channel: string, listener: (...args: any[]) => unknown) =>
          app.listeners.set(channel, listener),
        handle: (channel: string, handler: Handler) => {
          app.events.push(`handle:${channel}`);
          app.handlers.set(channel, handler);
        },
      },
      Tray: class {
        setContextMenu = noop;
        setToolTip = noop;
      },
      Menu: {
        setApplicationMenu: noop,
        buildFromTemplate: (template: typeof app.trayMenu) =>
          (app.trayMenu = template),
      },
      nativeImage: {
        createFromPath: () => ({
          resize: () => ({ setTemplateImage: noop }),
        }),
      },
      protocol: {
        registerSchemesAsPrivileged: noop,
        registerFileProtocol: noop,
      },
      shell: { openExternal: mocks.openExternal },
      dialog: {
        showMessageBox: mocks.showMessageBox,
        showOpenDialog: mocks.showOpenDialog,
      },
      screen: { on: noop },
      globalShortcut,
    },
  };
});
vi.mock("electron-serve", () => ({ default: vi.fn() }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("electron-store", () => ({
  default: class {
    private data: Map<string, unknown>;
    constructor({ name }: { name: string }) {
      if (!app.stores.has(name)) app.stores.set(name, new Map());
      this.data = app.stores.get(name)!;
    }
    get(key: string) {
      const value = this.data.get(key);
      return value === undefined ? value : JSON.parse(JSON.stringify(value));
    }
    set(key: string, value: unknown) {
      this.data.set(key, JSON.parse(JSON.stringify(value)));
    }
    delete(key: string) {
      this.data.delete(key);
    }
    clear() {
      this.data.clear();
    }
    get store() {
      return Object.fromEntries(this.data);
    }
  },
}));
vi.mock("../../main/helpers", () => ({
  createWindow: () => {
    const webContents = {
      on: () => {},
      once: () => {},
      isLoading: () => false,
      openDevTools: () => {},
      send: (...args: unknown[]) => app.sent.push(args),
      session: { webRequest: { onHeadersReceived: () => {} } },
    };
    app.webContents = webContents;
    return {
      maximize: () => {},
      isMaximized: () => true,
      isDestroyed: () => false,
      isMinimized: () => false,
      isVisible: () => true,
      focus: () => {},
      show: () => {},
      on: () => {},
      loadURL: async (url: string) => {
        app.events.push("load");
        app.loaded.push(url);
      },
      webContents,
    };
  },
}));
vi.mock("../../main/utils/callback-server", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../main/utils/callback-server")
  >()),
  CallbackServer: class {
    ensureListening = mocks.ensureListening;
  },
}));
vi.mock("../../main/utils/storage", () => ({
  storageManager: {
    ensureDirectories: async () => {},
    setCurrentUser: () => {},
    getRootDir: () => "/tmp/snapflow-test/library",
  },
}));
vi.mock("../../main/utils/secret-box", () => ({
  encryptSecret: (text: string) => `enc:${text}`,
  decryptSecret: (text: string) => text.slice(4),
  isLegacySecret: (text: unknown) => String(text).startsWith("aes:"),
  decryptLegacySecret: (text: string) => text.slice(4),
  isSecureStorageAvailable: () => true,
  requireSecureStorage: mocks.requireSecureStorage,
}));
vi.mock("../../main/utils/log-redaction", () => ({
  keepCredentialsOutOfLogs: vi.fn(),
  cleanLogFiles: vi.fn(),
}));
vi.mock("../../main/services/github", () => ({
  githubService: {
    canSignIn: true,
    startDeviceFlow: mocks.startDeviceFlow,
    waitForDeviceToken: mocks.waitForDeviceToken,
    getCurrentUser: mocks.getCurrentUser,
  },
}));
vi.mock("../../main/services/settings", () => ({
  captureScreenSettings: { getDefaultScreenId: () => null },
  homeScreenSettings: {
    get: () => ({ activeWorkspaceId: null }),
    update: mocks.saveHomePrefs,
  },
}));
vi.mock("../../main/services/debug-collector", () => ({
  sessionManager: {
    getActiveSession: () => null,
    startSession: mocks.startSession,
  },
}));
vi.mock("../../main/services/pending-session", () => ({
  sessionForReview: vi.fn(),
  pendingSessionStore: { load: () => app.pendingSession },
}));
vi.mock("../../main/services/issues", () => ({
  issueService: { removeRecordedText: async () => {} },
  snapService: {
    getSnaps: () => app.snaps,
    replaceAllSnaps: (snaps: Record<string, unknown>[]) => (app.snaps = snaps),
  },
}));
vi.mock("../../main/services/capture", () => ({ captureService: {} }));
vi.mock("../../main/services/connectors", async (importOriginal) => ({
  withoutSecrets: (
    await importOriginal<typeof import("../../main/services/connectors")>()
  ).withoutSecrets,
  connectorService: {
    getConnectors: mocks.getConnectors,
    addConnector: mocks.addConnector,
    deleteWorkspaceConnectors: async () => {},
  },
}));
vi.mock("../../main/services/updater", () => ({ updaterService: {} }));
vi.mock("../../main/services/zoho", () => ({
  zohoService: {
    get isConfigured() {
      return app.zohoConfigured;
    },
    getAuthUrl: () => "https://accounts.zoho.com/oauth/v2/auth",
  },
}));
vi.mock("../../main/services/clipboard", () => ({ clipboardService: {} }));
vi.mock("../../main/data/remove-ai-keys", () => ({
  removeSavedAiKeys: mocks.removeSavedAiKeys,
}));

const invoke = (channel: string, args?: unknown) =>
  app.handlers.get(channel)!({}, args);

const initialRoute = () => new URL(app.loaded[0]).pathname;

async function start(beforeReady?: () => void) {
  await import("../../main/main");
  beforeReady?.();
  await vi.waitFor(() => expect(mocks.ensureListening).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("main process startup without a server", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    app.events.length = 0;
    app.loaded.length = 0;
    app.sent.length = 0;
    app.handlers.clear();
    app.listeners.clear();
    app.shortcuts.clear();
    app.stores.clear();
    app.snaps = [];
    app.pendingSession = null;
    mocks.showMessageBox.mockResolvedValue({ response: 0 });
    process.argv[2] = "8888";
    mocks.ensureListening.mockResolvedValue(undefined);
    mocks.getConnectors.mockResolvedValue([]);
  });

  it("registers every handler before loading the window", async () => {
    await start();

    const firstLoad = app.events.indexOf("load");
    const handlersAfterLoad = app.events
      .slice(firstLoad)
      .filter((event) => event.startsWith("handle:"));
    expect(firstLoad).toBeGreaterThan(0);
    expect(handlersAfterLoad).toEqual([]);
  });

  it("ignores a Dock click until startup has created its window", async () => {
    await start(() => void app.listeners.get("activate")!());

    expect(app.events.filter((event) => event === "load")).toHaveLength(1);
    expect(app.events.indexOf("load")).toBeGreaterThan(
      app.events.findLastIndex((event) => event.startsWith("handle:"))
    );
  });

  it("opens onboarding on a fresh install, with a local profile and no sign-in", async () => {
    await start();

    expect(initialRoute()).toBe("/onboarding");
    const profile = await invoke("user:get");
    expect(profile.success).toBe(true);
    expect(profile.data.id).toEqual(expect.any(String));
    expect(await invoke("session:is-initialized")).toEqual({
      success: true,
      data: true,
    });
    for (const channel of [
      "user:login",
      "user:logout",
      "sync:to-cloud",
      "sync:from-cloud",
      "workspace:join",
      "workspace-member:invite",
      "connector:get-github-token",
      "connector:get-zoho-token",
    ]) {
      expect(app.handlers.has(channel), channel).toBe(false);
    }
  });

  it("has no sign-in when no account server is set", async () => {
    await start();

    expect(await invoke("account:get")).toMatchObject({
      success: true,
      data: { status: "off" },
    });
  });

  describe("with an account server set", () => {
    const user = { id: "acc-1", name: "Sam", email: "s@x.test" };
    const keepSession = (
      verified: boolean,
      expiresAt = "2099-01-01T00:00:00Z"
    ) =>
      app.stores.set(
        "snapflow-account",
        new Map([
          [
            "session",
            `enc:${JSON.stringify({
              endpoint: "https://cloud.example.test/v1",
              projectId: "p1",
              session: {
                token: "tok",
                expiresAt,
                user: { ...user, verified },
              },
            })}`,
          ],
        ])
      );

    beforeEach(() => {
      vi.stubEnv("APPWRITE_ENDPOINT", "https://cloud.example.test/v1");
      vi.stubEnv("APPWRITE_PROJECT_ID", "p1");
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new TypeError("offline");
        })
      );
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    it("shows sign-in before onboarding, with captures off", async () => {
      await start();

      expect(initialRoute()).toBe("/sign-in");
      app.listeners.get("route:change")!(
        { sender: app.webContents },
        "/sign-in"
      );
      expect(app.shortcuts.size).toBe(0);
    });

    it("opens offline for a signed-in user, linked to the local profile", async () => {
      keepSession(true);
      await start();

      expect(initialRoute()).toBe("/onboarding");
      expect((await invoke("user:get")).data.account).toMatchObject({
        id: "acc-1",
        email: "s@x.test",
      });
    });

    it("holds an unverified account at sign-in", async () => {
      keepSession(false);
      await start();

      expect(initialRoute()).toBe("/sign-in");
    });

    const keepTrackerSignIns = () =>
      app.stores.set(
        "snapflow-tracker-secrets",
        new Map([
          ["github-1", 'enc:{"accessToken":"fake-token"}'],
          ["app:zoho", 'enc:{"clientId":"c","clientSecret":"fake-secret"}'],
        ])
      );
    const trackerSignIns = () =>
      Array.from(app.stores.get("snapflow-tracker-secrets")!.keys()).filter(
        (key) => key !== "account:owner"
      ).length;
    const zohoApp = async () => (await invoke("connector:get-zoho-app")).data;
    const locked = { configured: false, clientId: "" };
    const answer = (status: number, type: string) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ type }, { status }))
      );

    it("locks tracker sign-ins with a session found expired", async () => {
      keepSession(true, "2000-01-01T00:00:00Z");
      keepTrackerSignIns();
      await start();

      expect(initialRoute()).toBe("/sign-in");
      expect(trackerSignIns()).toBe(2);
      expect(await zohoApp()).toEqual(locked);
    });

    it("locks tracker sign-ins when the server ended the session", async () => {
      keepSession(true);
      keepTrackerSignIns();
      answer(401, "user_session_not_found");
      await start();

      expect((await invoke("account:get")).data.status).toBe("signed-out");
      expect(trackerSignIns()).toBe(2);
      expect(await zohoApp()).toEqual(locked);
    });

    it.each([
      ["offline", () => {}],
      ["a server error", () => answer(500, "general_unknown")],
    ])("keeps tracker sign-ins when the check meets %s", async (_, arrange) => {
      keepSession(true);
      keepTrackerSignIns();
      arrange();
      await start();

      expect((await invoke("account:get")).data.status).toBe("signed-in");
      expect(trackerSignIns()).toBe(2);
      expect(await zohoApp()).toEqual({ configured: true, clientId: "c" });
    });

    it("signs out without touching the local profile or snaps", async () => {
      keepSession(true);
      app.snaps = [{ id: "SF-1", userId: "u", workspaceId: "ws-a" }];
      await start();
      const before = (await invoke("user:get")).data;
      const snaps = JSON.stringify(app.snaps);
      await invoke("connector:set-zoho-app", {
        clientId: "client",
        clientSecret: "fake-secret",
      });
      await invoke("connector:github-use-token", { token: "fake-token" });

      expect(await invoke("account:sign-out")).toMatchObject({
        success: true,
        data: { status: "signed-out" },
      });

      expect((await invoke("user:get")).data).toEqual(before);
      expect(JSON.stringify(app.snaps)).toBe(snaps);
      expect(app.stores.get("snapflow-account")!.size).toBe(0);
      expect(trackerSignIns()).toBe(1);
      expect(await zohoApp()).toEqual(locked);
      expect(
        await invoke("connector:set-zoho-app", {
          clientId: "other",
          clientSecret: "other",
        })
      ).toMatchObject({ success: false });
      expect(await invoke("connector:get-github-user")).toMatchObject({
        success: false,
      });
    });
  });

  it("re-encrypts credentials an earlier version stored weakly", async () => {
    app.stores.set(
      "snapflow-tracker-secrets",
      new Map([["github-1", 'aes:{"accessToken":"fake"}']])
    );

    await start();

    expect(app.stores.get("snapflow-tracker-secrets")!.get("github-1")).toBe(
      'enc:{"accessToken":"fake"}'
    );
  });

  it("does not start a tracker sign-in without secure storage", async () => {
    await start();
    mocks.requireSecureStorage.mockImplementation(() => {
      throw new Error("no secure storage");
    });

    for (const channel of [
      "connector:github-signin",
      "connector:github-use-token",
      "connector:zoho-signin",
    ]) {
      expect(await invoke(channel, { token: "fake-token" })).toEqual({
        success: false,
        error: "no secure storage",
      });
    }
    expect(mocks.openExternal).not.toHaveBeenCalled();
    mocks.requireSecureStorage.mockReset();
  });

  it("does not blame Zoho app details it cannot read", async () => {
    await start();
    app.zohoConfigured = false;
    mocks.requireSecureStorage.mockImplementation(() => {
      throw new Error("no secure storage");
    });

    try {
      for (const channel of ["connector:zoho-signin", "connector:add"]) {
        expect(await invoke(channel, { type: "zoho" })).toEqual({
          success: false,
          error: "no secure storage",
        });
      }
      mocks.requireSecureStorage.mockReset();
      expect((await invoke("connector:zoho-signin")).error).toContain(
        "client ID and secret"
      );
    } finally {
      app.zohoConfigured = true;
      mocks.requireSecureStorage.mockReset();
    }
  });

  it("goes Home after onboarding, and on later launches", async () => {
    await start();
    const tenant = await invoke("tenant:create", { name: "Acme" });
    const workspace = await invoke("workspace:create", {
      tenantId: tenant.data.id,
      name: "Web",
    });
    expect(workspace.success).toBe(true);

    expect(await invoke("onboarding:get-status")).toMatchObject({
      success: true,
      data: { isComplete: true, hasTenant: true, hasWorkspace: true },
    });

    vi.resetModules();
    app.loaded.length = 0;
    await start();
    expect(initialRoute()).toBe("/home");
  });

  it("adopts snaps an earlier, signed-in version left on this computer", async () => {
    app.stores.set(
      "snapflow-session",
      new Map([["user", { id: "old-user", name: "Sam", email: "s@x.test" }]])
    );
    app.stores.set(
      "snapflow-supabase-storage",
      new Map([["sb-token", "stored session"]])
    );
    app.snaps = [{ id: "SF-1", userId: "old-user", workspaceId: "ws-a" }];

    await start();

    expect(initialRoute()).toBe("/home");
    expect((await invoke("user:get")).data).toMatchObject({
      id: "old-user",
      name: "Sam",
    });
    expect(
      (await invoke("workspace:get-user-workspaces")).data.map(
        (ws: { id: string }) => ws.id
      )
    ).toEqual(["ws-a"]);
    expect(app.snaps).toEqual([
      { id: "SF-1", userId: "old-user", workspaceId: "ws-a" },
    ]);
    expect(app.stores.get("snapflow-supabase-storage")!.size).toBe(0);
  });

  it("deletes AI provider keys an earlier version saved", async () => {
    await start();

    expect(mocks.removeSavedAiKeys).toHaveBeenCalledWith("/tmp/snapflow-test");
  });

  it("offers no capture actions during onboarding", async () => {
    await start();
    const visit = (route: string) =>
      app.listeners.get("route:change")!({ sender: app.webContents }, route);
    const captureActions = () =>
      app.trayMenu
        .filter((item) => item.label?.includes("Capture"))
        .map((item) => item.enabled);
    visit("/home");
    expect(captureActions()).not.toContain(false);
    expect(app.shortcuts.size).toBeGreaterThan(0);

    visit("/onboarding");

    expect(captureActions().length).toBeGreaterThan(0);
    expect(captureActions()).not.toContain(true);
    expect(Array.from(app.shortcuts)).toEqual([]);
  });

  it("refuses a new capture session while one awaits review", async () => {
    app.pendingSession = { id: "session-1", screenshots: [] };
    await start();
    app.listeners.get("route:change")!({ sender: app.webContents }, "/home");

    app.trayMenu.find((item) => item.label?.includes("Start Capture Session"))!
      .click!();
    const viaWindow = await invoke("collector:start-session");

    expect(mocks.startSession).not.toHaveBeenCalled();
    expect(viaWindow.success).toBe(false);
    expect(viaWindow.error).toMatch(/review or discard/i);
    expect(mocks.showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringMatching(/review or discard/i),
      })
    );
  });

  it.each(["sync:issue", "sync:issue-zoho"])(
    "%s reports a missing snap as a failed result",
    async (channel) => {
      const { issueService } = await import("../../main/services/issues");
      Object.assign(issueService, {
        getIssueById: () => undefined,
        updateSyncStatus: async () => {
          throw new Error("Snap not found");
        },
      });
      await start();

      const result = await invoke(channel, {
        issueId: "SF-gone",
        connectorId: "c",
      });

      expect(result).toEqual({ success: false, error: "Issue not found" });
    }
  );

  it("reports a Zoho callback port clash instead of opening the browser", async () => {
    mocks.ensureListening.mockRejectedValue(new Error("Port 3000 is in use"));
    await start();

    const result = await invoke("connector:zoho-signin");

    expect(result).toEqual({ success: false, error: "Port 3000 is in use" });
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });

  it("signs in to GitHub with a code the user enters, and keeps the token in main", async () => {
    const approved = Promise.withResolvers<string>();
    mocks.startDeviceFlow.mockResolvedValue({
      deviceCode: "dev",
      userCode: "ABCD-1234",
      verificationUri: "https://github.com/login/device",
      expiresIn: 900,
      interval: 5,
    });
    mocks.waitForDeviceToken.mockReturnValue(approved.promise);
    mocks.addConnector.mockImplementation(async (_u, workspaceId, c) => ({
      id: "gh-1",
      workspaceId,
      ...c,
    }));
    await start();

    expect(await invoke("connector:github-signin")).toEqual({
      success: true,
      data: {
        userCode: "ABCD-1234",
        verificationUri: "https://github.com/login/device",
      },
    });
    expect(mocks.openExternal).toHaveBeenCalledWith(
      "https://github.com/login/device"
    );
    approved.resolve("gho_token");
    await vi.waitFor(() =>
      expect(app.sent).toContainEqual(["github-oauth-success"])
    );

    const added = await invoke("connector:add", {
      workspaceId: "ws",
      name: "GitHub",
      type: "github",
      config: { owner: "acme", repo: "app" },
    });

    expect(mocks.addConnector.mock.calls[0][2].config).toEqual({
      owner: "acme",
      repo: "app",
      accessToken: "gho_token",
    });
    expect(added.data.config).toEqual({ owner: "acme", repo: "app" });
  });

  it("refuses a connector without a sign-in or token", async () => {
    await start();

    expect(
      await invoke("connector:add", {
        workspaceId: "ws",
        name: "GitHub",
        type: "github",
        config: { owner: "acme", repo: "app", accessToken: "from-renderer" },
      })
    ).toEqual({ success: false, error: "Sign in to GitHub first." });
    expect(mocks.addConnector).not.toHaveBeenCalled();
  });

  it("accepts a pasted GitHub token once GitHub confirms it", async () => {
    mocks.getCurrentUser.mockResolvedValue({ login: "sam" });
    mocks.addConnector.mockImplementation(async (_u, workspaceId, c) => ({
      id: "gh-1",
      workspaceId,
      ...c,
    }));
    await start();

    expect(
      await invoke("connector:github-use-token", { token: " ghp_pasted " })
    ).toEqual({ success: true, data: { login: "sam" } });
    await invoke("connector:add", {
      workspaceId: "ws",
      name: "GitHub",
      type: "github",
      config: { owner: "acme", repo: "app" },
    });

    expect(mocks.getCurrentUser).toHaveBeenCalledWith("ghp_pasted");
    expect(mocks.addConnector.mock.calls[0][2].config.accessToken).toBe(
      "ghp_pasted"
    );
  });

  it("never lists connector tokens to the screens", async () => {
    mocks.getConnectors.mockResolvedValue([
      {
        id: "zo",
        type: "zoho",
        config: {
          portalId: "p",
          projectId: "j",
          accessToken: "a",
          refreshToken: "r",
        },
      },
    ]);
    await start();

    expect(
      (await invoke("connector:list", { workspaceId: "ws" })).data[0].config
    ).toEqual({ portalId: "p", projectId: "j" });
  });

  it("keeps the user's Zoho app details and reports only the client ID", async () => {
    await start();

    expect(
      await invoke("connector:set-zoho-app", {
        clientId: "client",
        clientSecret: "secret",
      })
    ).toEqual({ success: true });

    expect(await invoke("connector:get-zoho-app")).toEqual({
      success: true,
      data: { configured: true, clientId: "client" },
    });
    expect(app.stores.get("snapflow-tracker-secrets")!.get("app:zoho")).toMatch(
      /^enc:/
    );
  });

  it("lets the user replace and then remove their Zoho app details", async () => {
    await start();
    await invoke("connector:set-zoho-app", {
      clientId: "mistyped",
      clientSecret: "old-secret",
    });

    await invoke("connector:set-zoho-app", {
      clientId: "client",
      clientSecret: "rotated",
    });
    expect(await invoke("connector:get-zoho-app")).toEqual({
      success: true,
      data: { configured: true, clientId: "client" },
    });

    expect(await invoke("connector:clear-zoho-app")).toEqual({
      success: true,
    });
    expect(await invoke("connector:get-zoho-app")).toEqual({
      success: true,
      data: { configured: false, clientId: "" },
    });
  });
});

describe("code sources", () => {
  let folder: string;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    app.sent.length = 0;
    app.handlers.clear();
    app.stores.clear();
    mocks.ensureListening.mockResolvedValue(undefined);
    folder = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "snapflow-startup-"))
    );
    fs.writeFileSync(path.join(folder, "go.mod"), "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("are refused, without opening a dialog, while agents are off", async () => {
    vi.stubEnv("SNAPFLOW_AGENTS", "0");
    await start();

    expect(await invoke("app:feature-flags")).toMatchObject({ agents: false });
    for (const action of [
      "list",
      "add-folder",
      "update",
      "remove",
      "setup",
      "refresh",
    ]) {
      expect(
        await invoke(`source:${action}`, {
          workspaceId: "ws",
          sourceId: "s",
          updates: {},
        }),
        action
      ).toEqual({
        success: false,
        error: "Agents are turned off in this build.",
      });
    }
    expect(mocks.showOpenDialog).not.toHaveBeenCalled();
  });

  it("come from the folder dialog, report progress and go with their workspace", async () => {
    vi.stubEnv("SNAPFLOW_AGENTS", "1");
    await start();
    expect(await invoke("app:feature-flags")).toMatchObject({ agents: true });
    const tenantId = (await invoke("tenant:create", { name: "Acme" })).data.id;
    const create = (name: string) =>
      invoke("workspace:create", { tenantId, name });
    const workspaceId = (await create("Web")).data.id;
    await create("Mobile");

    mocks.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await invoke("source:add-folder", { workspaceId })).toEqual({
      success: true,
      data: null,
    });

    mocks.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [folder],
    });
    const added = await invoke("source:add-folder", {
      workspaceId,
      path: "/from/the/renderer",
    });
    expect(added.data.path).toBe(folder);
    const ids = { workspaceId, sourceId: added.data.id };
    expect((await invoke("source:setup", ids)).data.language).toBe("Go");
    expect(app.sent).toContainEqual([
      "source:progress",
      { ...ids, state: "ready", step: "read" },
    ]);

    expect(await invoke("workspace:delete", { workspaceId })).toEqual({
      success: true,
    });
    expect((await invoke("source:list", { workspaceId })).data).toEqual([]);
    expect(fs.readdirSync(folder)).toEqual(["go.mod"]);
  });
});
