import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stores = vi.hoisted(() => new Map<string, Map<string, unknown>>());
const network = vi.hoisted(() => ({
  fetch: vi.fn(),
  isOnline: vi.fn(() => true),
}));

vi.mock("electron", () => ({ net: network }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("electron-store", () => ({
  default: class {
    private data: Map<string, unknown>;
    constructor({ name, defaults }: { name: string; defaults: object }) {
      if (!stores.has(name)) {
        stores.set(name, new Map(Object.entries(defaults)));
      }
      this.data = stores.get(name)!;
    }
    get(key: string) {
      return this.data.get(key);
    }
    set(key: string, value: unknown) {
      this.data.set(key, value);
    }
    delete(key: string) {
      this.data.delete(key);
    }
    clear() {
      this.data.clear();
    }
  },
}));
vi.mock("../../../main/utils/storage", () => ({
  storageManager: {
    setCurrentUser: vi.fn(),
    clearCurrentUser: vi.fn(),
    ensureDirectories: vi.fn(),
  },
}));
vi.mock("../../../main/services/sync", () => ({
  syncService: {
    fetchFromCloud: vi.fn(async () => ({ success: true, errors: [] })),
  },
}));

const SESSION_KEY = "sb-auth-auth-token";
const HOUR = 3600;

const remoteUser = {
  id: "user-1",
  email: "person@example.com",
  user_metadata: { name: "Person" },
  created_at: "2026-01-01T00:00:00Z",
};

const nowSeconds = () => Math.floor(Date.now() / 1000);

const tokens = (expiresAt: number) =>
  JSON.stringify({
    access_token: "old-access",
    refresh_token: "old-refresh",
    token_type: "bearer",
    expires_in: HOUR,
    expires_at: expiresAt,
    user: remoteUser,
  });

function seedSession(expiresAt: number) {
  stores.set(
    "snapflow-supabase-storage",
    new Map([[SESSION_KEY, tokens(expiresAt)]])
  );
  stores.set(
    "snapflow-session",
    new Map<string, unknown>([
      ["userId", remoteUser.id],
      ["user", { id: remoteUser.id, name: "Person", email: remoteUser.email }],
      ["expiresAt", expiresAt * 1000],
    ])
  );
}

const storedSession = () =>
  stores.get("snapflow-supabase-storage")?.get(SESSION_KEY);

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function serverOnline() {
  network.fetch.mockImplementation(async (url: string) => {
    if (url.includes("/token")) {
      return reply({
        access_token: "new-access",
        refresh_token: "new-refresh",
        token_type: "bearer",
        expires_in: HOUR,
        user: remoteUser,
      });
    }
    return reply(remoteUser);
  });
}

function serverUnreachable() {
  network.isOnline.mockReturnValue(false);
  network.fetch.mockRejectedValue(new Error("net::ERR_INTERNET_DISCONNECTED"));
}

function serverRejectsSession() {
  network.fetch.mockImplementation(async () =>
    reply({ code: "refresh_token_not_found", msg: "Invalid token" }, 400)
  );
}

/** A server that leaves requests open until the client gives up on them. */
const noAnswer = (_url: string, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) =>
    init?.signal?.addEventListener("abort", () =>
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
    )
  );

async function load() {
  const { sessionManager } = await import("../../../main/utils/session");
  const supabase = await import("../../../main/utils/supabase");
  const { authService } = await import("../../../main/services/auth");
  return { sessionManager, authService, ...supabase };
}

/** Run startup, letting the SDK's retry back-off and our wait limit elapse. */
async function settle<T>(work: Promise<T>, ms = 60_000): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms);
  return work;
}

describe("session across launches", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubEnv("SUPABASE_URL", "http://auth.test");
    vi.stubEnv("SUPABASE_ANON_KEY", "test-anon-key");
    stores.clear();
    network.fetch.mockReset();
    network.isOnline.mockReturnValue(true);
  });

  afterEach(async () => {
    await global.__supabaseClient?.auth.stopAutoRefresh();
    global.__supabaseClient = undefined;
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("stays signed in when relaunched after the access token expired", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverOnline();
    const { sessionManager } = await load();

    await settle(sessionManager.initialize(), 100);

    expect(sessionManager.getUserId()).toBe(remoteUser.id);
    expect(storedSession()).toContain("new-refresh");
    expect(sessionManager.getSessionExpiryTime()).toBeGreaterThan(Date.now());
  });

  it("stays signed in when relaunched offline, without waiting", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverUnreachable();
    const { sessionManager } = await load();

    const startup = sessionManager.initialize();
    await vi.advanceTimersByTimeAsync(10);

    expect(sessionManager.isInitialized()).toBe(true);
    expect(sessionManager.getUserId()).toBe(remoteUser.id);

    await settle(startup);
    expect(sessionManager.getUserId()).toBe(remoteUser.id);
    expect(storedSession()).toContain("old-refresh");
  });

  it("stops waiting for a server that does not answer", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    network.fetch.mockReturnValue(new Promise(() => {}));
    const { sessionManager } = await load();

    void sessionManager.initialize();
    await vi.advanceTimersByTimeAsync(2_100);

    expect(sessionManager.isInitialized()).toBe(true);
    expect(sessionManager.getUserId()).toBe(remoteUser.id);
  });

  it("runs a server check only after a slow restore finishes", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverOnline();
    const answer = network.fetch.getMockImplementation()!;
    network.fetch.mockImplementation(
      (url: string) =>
        new Promise((resolve) => setTimeout(() => resolve(answer(url)), 1_400))
    );
    const { sessionManager } = await load();
    void sessionManager.initialize();
    await vi.advanceTimersByTimeAsync(2_100);
    expect(sessionManager.isInitialized()).toBe(true);

    const check = sessionManager.afterRestore(async (userId) => ({
      userId,
      session: storedSession(),
    }));

    await expect(settle(check, 5_000)).resolves.toEqual({
      userId: remoteUser.id,
      session: expect.stringContaining("new-refresh"),
    });
  });

  it.each([
    ["an expired", "does not answer", -2 * HOUR, noAnswer],
    [
      "an expired",
      "cannot be connected to",
      -2 * HOUR,
      () => Promise.reject(new Error("net::ERR_NAME_NOT_RESOLVED")),
    ],
    ["a valid", "does not answer", HOUR, noAnswer],
  ])(
    "gives up on checks, still signed in, when %s token meets a server that %s",
    async (_token, _server, expiresIn, fetch) => {
      seedSession(nowSeconds() + expiresIn);
      network.fetch.mockImplementation(fetch);
      const { sessionManager, getSupabase } = await load();
      const query = async () => {
        const { error } = await getSupabase()!.from("workspaces").select();
        if (error) throw new Error(error.message);
      };
      const failed = vi.fn();
      const dropped = vi.fn();
      sessionManager.onAccountDropped(dropped);
      void sessionManager.initialize();
      await vi.advanceTimersByTimeAsync(2_100);

      sessionManager.afterRestore(query).catch(failed);
      await vi.advanceTimersByTimeAsync(2_900);
      expect(failed).toHaveBeenCalledTimes(1);

      sessionManager.afterRestore(query).catch(failed);
      await vi.advanceTimersByTimeAsync(1);
      expect(failed).toHaveBeenCalledTimes(2);
      expect(sessionManager.getUserId()).toBe(remoteUser.id);
      expect(dropped).not.toHaveBeenCalled();

      serverOnline();
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      await expect(
        settle(
          sessionManager.afterRestore(async (userId) => userId),
          100
        )
      ).resolves.toBe(remoteUser.id);
    }
  );

  const slowCheck = () =>
    new Promise((resolve) => setTimeout(() => resolve("done"), 20_000));

  it("lets a check run its course once restore has settled", async () => {
    seedSession(nowSeconds() + HOUR);
    serverOnline();
    const { sessionManager } = await load();
    await settle(sessionManager.initialize(), 100);

    const check = sessionManager.afterRestore(slowCheck);

    await expect(settle(check, 20_000)).resolves.toBe("done");
  });

  it("does not limit a check after sign-in", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    network.fetch.mockImplementation(noAnswer);
    const { sessionManager, authService } = await load();
    void sessionManager.initialize();
    await vi.advanceTimersByTimeAsync(2_100);

    stores
      .get("snapflow-supabase-storage")!
      .set(SESSION_KEY, tokens(nowSeconds() + HOUR));
    await sessionManager.setUser(authService.mapSessionUser(remoteUser as any));
    const check = sessionManager.afterRestore(slowCheck);

    await expect(settle(check)).resolves.toBe("done");
  });

  it("drops the account when its stored session is rejected at launch", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverRejectsSession();
    const { sessionManager } = await load();
    const dropped = vi.fn();
    const ended = vi.fn();
    sessionManager.onAccountDropped(dropped);
    sessionManager.onSessionEnded(ended);

    await settle(sessionManager.initialize(), 100);

    expect(dropped).toHaveBeenCalledTimes(1);
    expect(ended).not.toHaveBeenCalled();
  });

  it.each([
    ["the same account", remoteUser.id, 0],
    ["a different account", "user-2", 1],
  ])("on sign-in by %s, drops accordingly", async (_, id, times) => {
    seedSession(nowSeconds() + HOUR);
    serverOnline();
    const { sessionManager, authService } = await load();
    const dropped = vi.fn();
    sessionManager.onAccountDropped(dropped);
    await settle(sessionManager.initialize(), 100);

    await sessionManager.setUser(
      authService.mapSessionUser({ ...remoteUser, id } as any)
    );

    expect(dropped).toHaveBeenCalledTimes(times);
  });

  it("fails a check, still signed in, when there is no usable session", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    network.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/auth/"))
        throw new Error("net::ERR_CONNECTION_REFUSED");
      return reply([]);
    });
    const { sessionManager } = await load();
    const dropped = vi.fn();
    sessionManager.onAccountDropped(dropped);
    await settle(sessionManager.initialize());
    const check = vi.fn();

    const outcome = expect(sessionManager.afterRestore(check)).rejects.toThrow(
      "no session"
    );
    await vi.advanceTimersByTimeAsync(60_000);

    await outcome;
    expect(check).not.toHaveBeenCalled();
    expect(sessionManager.getUserId()).toBe(remoteUser.id);
    expect(dropped).not.toHaveBeenCalled();
  });

  it("does not hold a check while offline", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverUnreachable();
    const { sessionManager } = await load();
    void sessionManager.initialize();
    await vi.advanceTimersByTimeAsync(10);
    const check = vi.fn();

    await expect(sessionManager.afterRestore(check)).rejects.toThrow("offline");

    expect(check).not.toHaveBeenCalled();
  });

  it("does not run a check for a session rejected during restore", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverRejectsSession();
    const { sessionManager } = await load();
    const startup = sessionManager.initialize();
    const check = vi.fn();

    const outcome = expect(sessionManager.afterRestore(check)).rejects.toThrow(
      "not authenticated"
    );
    await settle(startup, 100);

    await outcome;
    expect(check).not.toHaveBeenCalled();
  });

  it("is ready immediately when signed out", async () => {
    const { sessionManager } = await load();

    await settle(sessionManager.initialize(), 10);

    expect(sessionManager.isInitialized()).toBe(true);
    expect(sessionManager.getUser()).toBeNull();
  });

  it("signs out when the server rejects the stored session", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverRejectsSession();
    const { sessionManager } = await load();

    await settle(sessionManager.initialize());

    expect(sessionManager.getUser()).toBeNull();
    expect(sessionManager.hasStoredSession()).toBe(false);
    expect(storedSession()).toBeUndefined();
  });

  it("keeps the user when an expired token cannot be refreshed offline", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverUnreachable();
    const { sessionManager } = await load();
    const ended = vi.fn();
    sessionManager.onSessionEnded(ended);
    await settle(sessionManager.initialize());

    await settle(sessionManager.refreshSession());

    expect(sessionManager.getUserId()).toBe(remoteUser.id);
    expect(ended).not.toHaveBeenCalled();
  });

  it("reports a session that the server ends while the app is open", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverUnreachable();
    const { sessionManager } = await load();
    const ended = vi.fn();
    sessionManager.onSessionEnded(ended);
    await settle(sessionManager.initialize());

    serverRejectsSession();
    network.isOnline.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await settle(sessionManager.refreshSession());

    expect(sessionManager.getUser()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("forgets the stored session when signing out offline", async () => {
    seedSession(nowSeconds() - 2 * HOUR);
    serverUnreachable();
    const { sessionManager } = await load();
    const ended = vi.fn();
    sessionManager.onSessionEnded(ended);
    await settle(sessionManager.initialize());

    await settle(sessionManager.clearUser());

    expect(sessionManager.getUser()).toBeNull();
    expect(storedSession()).toBeUndefined();
    expect(ended).not.toHaveBeenCalled();
  });

  it("uses one client in production so refreshes cannot compete", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { getSupabase } = await load();

    expect(getSupabase()).toBe(getSupabase());
  });

  it.each([
    ["asks for email confirmation", {}, true],
    [
      "signs in straight away",
      { access_token: "a", refresh_token: "r", expires_in: HOUR },
      false,
    ],
  ])("after sign-up %s as the server requires", async (_, tokens, needed) => {
    network.fetch.mockImplementation(async () =>
      reply(
        "access_token" in tokens ? { ...tokens, user: remoteUser } : remoteUser
      )
    );
    const { authService } = await load();

    const result = await settle(
      authService.createUser("Person", remoteUser.email, "password-1"),
      10
    );

    expect(result.needsEmailConfirmation).toBe(needed);
    expect(result.user.id).toBe(remoteUser.id);
  });

  it("asks for a reset email that returns to the app", async () => {
    network.fetch.mockImplementation(async () => reply({}));
    const { authService } = await load();

    await settle(authService.requestPasswordReset(remoteUser.email), 10);

    const url = new URL(network.fetch.mock.calls[0][0]);
    expect(url.pathname).toBe("/auth/v1/recover");
    expect(url.searchParams.get("redirect_to")).toBe(
      "snapflow://auth/callback"
    );
  });
});
