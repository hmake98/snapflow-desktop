import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, args?: unknown) => Promise<any>;

const app = vi.hoisted(() => ({
  events: [] as string[],
  handlers: new Map<string, Handler>(),
  listeners: new Map<string, (...args: any[]) => unknown>(),
  sent: [] as unknown[][],
  user: null as { id: string; email: string } | null,
  supabase: null as unknown,
  dropAccount: () => {},
  shortcuts: new Set<string>(),
  trayMenu: [] as { label?: string; enabled?: boolean; click?: () => void }[],
  webContents: null as unknown,
  pendingSession: null as unknown,
}));

const mocks = vi.hoisted(() => ({
  openExternal: vi.fn(),
  setUser: vi.fn(),
  clearUser: vi.fn(),
  createUser: vi.fn(),
  setSession: vi.fn(),
  setNewPassword: vi.fn(),
  ensureListening: vi.fn(),
  exchangeCodeForToken: vi.fn(),
  saveHomePrefs: vi.fn(),
  afterRestore: vi.fn(),
  startSession: vi.fn(),
  showMessageBox: vi.fn(),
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
    default: {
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
      dialog: { showMessageBox: mocks.showMessageBox },
      screen: { on: noop },
      globalShortcut,
    },
  };
});
vi.mock("electron-serve", () => ({ default: vi.fn() }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("electron-store", () => ({ default: class {} }));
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
      loadURL: async () => {
        app.events.push("load");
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
vi.mock("../../main/utils/session", () => ({
  sessionManager: {
    initialize: async () => {},
    onSessionEnded: () => {},
    onAccountDropped: (handler: () => void) => (app.dropAccount = handler),
    hasStoredSession: () => false,
    getUser: () => app.user,
    getUserId: () => app.user?.id ?? null,
    getSessionExpiryTime: () => null,
    setUser: mocks.setUser,
    clearUser: mocks.clearUser,
    afterRestore: mocks.afterRestore,
  },
}));
vi.mock("../../main/services/auth", () => ({
  authService: {
    createUser: mocks.createUser,
    setSession: mocks.setSession,
    setNewPassword: mocks.setNewPassword,
    getSession: async () => null,
  },
}));
vi.mock("../../main/utils/storage", () => ({
  storageManager: { ensureDirectories: async () => {} },
}));
vi.mock("../../main/utils/supabase", () => ({
  getSupabase: () => app.supabase,
  getSupabaseAdmin: () => null,
}));
vi.mock("../../main/utils/secure-config", () => ({
  secureConfig: { initialize: async () => {} },
  getEnvStatus: () => ({ missing: [], missingOptional: [], loaded: {} }),
}));
vi.mock("../../main/services/github", () => ({
  githubService: {
    getAuthUrl: () => "https://github.example/authorize",
    exchangeCodeForToken: mocks.exchangeCodeForToken,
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
}));
vi.mock("../../main/services/capture", () => ({ captureService: {} }));
vi.mock("../../main/services/connectors", () => ({
  connectorService: { getConnectors: async () => [] },
}));
vi.mock("../../main/services/updater", () => ({ updaterService: {} }));
vi.mock("../../main/services/sync", () => ({ syncService: {} }));
vi.mock("../../main/services/zoho", () => ({ zohoService: {} }));
vi.mock("../../main/services/clipboard", () => ({ clipboardService: {} }));
vi.mock("../../main/services/ai", () => ({ aiService: {}, AiService: {} }));

const person = { id: "user-1", email: "person@example.com" };
const RECOVERY_LINK =
  "snapflow://auth/callback#access_token=a&refresh_token=r&type=recovery";

const invoke = (channel: string, args?: unknown) =>
  app.handlers.get(channel)!({}, args);

const openLink = (url: string) =>
  app.listeners.get("open-url")!({ preventDefault: () => {} }, url);

const navigations = () =>
  app.sent.filter(([channel]) => channel === "navigate").map(([, to]) => to);

type Tables = Record<string, object[]>;

/**
 * A database client answering as PostgREST does, where asking for one object
 * and matching no row is error PGRST116, and an insert answers with its row.
 * The request numbered or matched by `failing` errors.
 */
function database(
  tables: Tables,
  failing?: number | ((table: string, method: string) => boolean)
) {
  let requests = 0;
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const table = new URL(String(url)).pathname.split("/").pop()!;
    const fails =
      typeof failing === "function"
        ? failing(table, init!.method!)
        : failing === 0 || failing === requests + 1;
    requests++;
    if (fails) {
      return Response.json({ message: "query failed" }, { status: 500 });
    }
    const rows =
      init?.method === "POST"
        ? [JSON.parse(String(init.body))]
        : (tables[table] ?? []);
    const accept = new Headers(init?.headers).get("accept");
    if (!accept?.includes("vnd.pgrst.object")) return Response.json(rows);
    return rows.length
      ? Response.json(rows[0])
      : Response.json({ code: "PGRST116" }, { status: 406 });
  };
  const client: SupabaseClient = createClient("http://db.test", "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch },
  });
  return { client, requests: () => requests };
}

const finished = {
  onboarding_progress: [{ current_step: 5, is_complete: true }],
  workspaces: [{ id: "ws-1", tenant_id: "tenant-1" }],
};

async function start(beforeReady?: () => void) {
  await import("../../main/main");
  beforeReady?.();
  await vi.waitFor(() => expect(mocks.ensureListening).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("main process startup and sign-in", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    app.events.length = 0;
    app.sent.length = 0;
    app.handlers.clear();
    app.listeners.clear();
    app.shortcuts.clear();
    app.user = null;
    app.supabase = null;
    app.pendingSession = null;
    mocks.showMessageBox.mockResolvedValue({ response: 0 });
    mocks.ensureListening.mockResolvedValue(undefined);
    mocks.clearUser.mockResolvedValue(undefined);
    mocks.setSession.mockResolvedValue({ user: person });
    mocks.afterRestore.mockImplementation(async (check) => check(app.user?.id));
    mocks.setUser.mockImplementation(async (user) => {
      app.user = user;
    });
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

  it("offers no capture actions on the password reset screen", async () => {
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

    visit("/reset-password");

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

  it("does not sign in an account that still needs confirmation", async () => {
    mocks.createUser.mockResolvedValue({
      user: person,
      needsEmailConfirmation: true,
    });
    await start();

    const result = await invoke("user:create", {
      name: "Person",
      email: person.email,
      password: "password-1",
    });

    expect(result).toEqual({
      success: true,
      data: { needsEmailConfirmation: true, email: person.email },
    });
    expect(mocks.setUser).not.toHaveBeenCalled();
  });

  it("handles an email link that launched the app", async () => {
    await start(() => openLink(RECOVERY_LINK));

    await vi.waitFor(() => expect(navigations()).toEqual(["/reset-password"]));
    expect(mocks.setSession).toHaveBeenCalledWith("a", "r");
  });

  it("sets a new password only after a reset link", async () => {
    await start();
    app.user = person;
    const refused = await invoke("user:set-new-password", {
      password: "password-2",
    });
    expect(refused.success).toBe(false);
    expect(mocks.setNewPassword).not.toHaveBeenCalled();

    openLink(RECOVERY_LINK);
    await vi.waitFor(() => expect(navigations()).toEqual(["/reset-password"]));
    const accepted = await invoke("user:set-new-password", {
      password: "password-2",
    });

    expect(accepted).toEqual({
      success: true,
      data: { redirectTo: "/onboarding" },
    });
    expect(mocks.setNewPassword).toHaveBeenCalledWith("password-2");
  });

  it("shows why an expired email link did not work", async () => {
    await start();

    openLink(
      "snapflow://auth/callback#error=access_denied&error_description=Email+link+has+expired"
    );

    await vi.waitFor(() =>
      expect(app.sent).toContainEqual([
        "user-oauth-error",
        "Email link has expired",
      ])
    );
    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it.each(["sync:issue", "sync:issue-zoho"])(
    "%s reports a missing snap as a failed result",
    async (channel) => {
      const { zohoService } = await import("../../main/services/zoho");
      Object.assign(zohoService, { isConfigured: true });
      const { issueService } = await import("../../main/services/issues");
      Object.assign(issueService, {
        getIssueById: () => undefined,
        updateSyncStatus: async () => {
          throw new Error("Snap not found");
        },
      });
      await start();
      app.user = person;

      const result = await invoke(channel, {
        issueId: "SF-gone",
        connectorId: "c",
      });

      expect(result).toEqual({ success: false, error: "Issue not found" });
    }
  );

  it("reports a callback port clash instead of opening the browser", async () => {
    mocks.ensureListening.mockRejectedValue(new Error("Port 3000 is in use"));
    await start();

    const result = await invoke("connector:github-signin");

    expect(result).toEqual({ success: false, error: "Port 3000 is in use" });
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });

  it("reports a check that could not reach the server as failed", async () => {
    mocks.afterRestore.mockRejectedValue(new Error("Server unreachable"));
    await start();
    app.user = person;

    for (const channel of [
      "onboarding:get-status",
      "workspace:get-user-workspaces",
    ]) {
      expect(await invoke(channel)).toEqual({
        success: false,
        error: "Server unreachable",
      });
    }
  });

  it.each([
    [
      "an owner",
      { ...finished, tenants: [{ id: "tenant-1", owner_id: person.id }] },
    ],
    [
      "an invited member",
      {
        ...finished,
        workspace_members: [
          { workspace_id: "ws-1", workspaces: { tenant_id: "tenant-1" } },
        ],
      },
    ],
  ] as [string, Tables][])(
    "fails the status check of %s whichever query fails",
    async (_, tables) => {
      await start();
      app.user = person;
      const healthy = database(tables);
      app.supabase = healthy.client;
      expect(await invoke("onboarding:get-status")).toMatchObject({
        success: true,
        data: { isComplete: true },
      });
      expect(healthy.requests()).toBeGreaterThan(0);

      for (let failing = 1; failing <= healthy.requests(); failing++) {
        app.supabase = database(tables, failing).client;
        expect(
          await invoke("onboarding:get-status"),
          `query ${failing}`
        ).toEqual({ success: false, error: "query failed" });
      }
    }
  );

  it.each(["POST", "PATCH"])(
    "completes a join if the onboarding %s request fails",
    async (failing) => {
      await start();
      app.user = person;
      app.supabase = database(
        {},
        (table, method) => table === "onboarding_progress" && method === failing
      ).client;

      expect(
        await invoke("workspace:join", { workspaceId: "ws-1", role: "member" })
      ).toEqual({
        success: true,
        data: { alreadyOnboarded: false, nextPendingInvite: null },
      });
    }
  );

  it("goes Home after a password change if the next lookup fails", async () => {
    await start();
    openLink(RECOVERY_LINK);
    await vi.waitFor(() => expect(navigations()).toEqual(["/reset-password"]));
    app.supabase = database({}, 0).client;

    expect(
      await invoke("user:set-new-password", { password: "password-2" })
    ).toEqual({ success: true, data: { redirectTo: "/home" } });
  });

  it("clears the saved workspace when the account is dropped", async () => {
    await start();
    await invoke("workspace:set-active", { workspaceId: "ws-previous" });

    app.dropAccount();

    expect(await invoke("workspace:get-active")).toEqual({
      success: true,
      data: null,
    });
    expect(mocks.saveHomePrefs).toHaveBeenLastCalledWith({
      activeWorkspaceId: null,
    });
  });

  it("clears the previous account's workspace on sign-out", async () => {
    await start();
    await invoke("workspace:set-active", { workspaceId: "ws-previous" });

    await invoke("user:logout");

    expect(await invoke("workspace:get-active")).toEqual({
      success: true,
      data: null,
    });
    expect(mocks.saveHomePrefs).toHaveBeenLastCalledWith({
      activeWorkspaceId: null,
    });
  });
});
