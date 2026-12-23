import http from "http";
import type { AddressInfo } from "net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AccountServerError,
  type AccountServer,
  type AccountUser,
} from "../../../main/data/account-server";
import { AccountSessionStore } from "../../../main/data/account-session";
import {
  LocalConnectorSecrets,
  mapKeyValue,
} from "../../../main/data/local-stores";
import {
  TrackerApps,
  TrackerCredentials,
  TRACKERS_LOCKED,
} from "../../../main/data/tracker-apps";
import {
  AccountService,
  type AccountHost,
} from "../../../main/services/account";
import { createAccountCallbackHandler } from "../../../main/utils/account-callbacks";

vi.mock("electron-store", () => ({ default: class {} }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../main/services/profile", () => ({ profileService: {} }));

const config = { endpoint: "https://cloud.example.test/v1", projectId: "p1" };

/** An account server in memory. Emails "sent" are kept in `outbox`. */
class FakeServer implements AccountServer {
  users = new Map<string, AccountUser & { password: string }>();
  tokens = new Map<string, string>();
  secrets = new Map<string, string>();
  outbox: { kind: string; url: URL }[] = [];
  gitHubTokens = new Map<string, string>();
  offline = false;
  private count = 0;

  private reach() {
    if (this.offline) throw new AccountServerError(0);
  }

  private open(userId: string) {
    const token = `token-${++this.count}`;
    this.tokens.set(token, userId);
    return { token, expiresAt: "2099-01-01T00:00:00.000Z" };
  }

  private mail(kind: string, returnUrl: string, userId: string) {
    const url = new URL(returnUrl);
    const secret = `${kind}-secret-${++this.count}`;
    this.secrets.set(secret, userId);
    url.searchParams.set("userId", userId);
    url.searchParams.set("secret", secret);
    this.outbox.push({ kind, url });
  }

  private spend(userId: string, secret: string) {
    if (this.secrets.get(secret) !== userId) {
      throw new AccountServerError(401, "user_invalid_token");
    }
    this.secrets.delete(secret);
    return this.users.get(userId)!;
  }

  addUser(user: Partial<AccountUser> & { password?: string } = {}) {
    const added = {
      id: "sam",
      name: "Sam",
      email: "sam@x.test",
      verified: true,
      password: "correct horse",
      ...user,
    };
    this.users.set(added.id, added);
    return added;
  }

  signUp: AccountServer["signUp"] = async ({ userId, ...rest }) => {
    this.reach();
    this.users.set(userId, { id: userId, verified: false, ...rest });
  };
  createEmailSession: AccountServer["createEmailSession"] = async (
    email,
    password
  ) => {
    this.reach();
    const user = Array.from(this.users.values()).find((u) => u.email === email);
    if (user?.password !== password) {
      throw new AccountServerError(401, "user_invalid_credentials");
    }
    return this.open(user.id);
  };
  createTokenSession = vi.fn(async (tokenId: string, secret: string) => {
    this.reach();
    const userId = this.gitHubTokens.get(`${tokenId}:${secret}`);
    if (!userId) throw new AccountServerError(401, "user_invalid_token");
    return this.open(userId);
  });
  deleteSession: AccountServer["deleteSession"] = async (token) => {
    this.reach();
    this.tokens.delete(token);
  };
  getUser: AccountServer["getUser"] = async (token) => {
    this.reach();
    const user = this.users.get(this.tokens.get(token) ?? "");
    if (!user) throw new AccountServerError(401, "general_unauthorized_scope");
    const { password: _password, ...rest } = user;
    return rest;
  };
  sendVerification: AccountServer["sendVerification"] = async (token, url) => {
    this.reach();
    this.mail("verify", url, this.tokens.get(token)!);
  };
  confirmVerification = vi.fn(async (userId: string, secret: string) => {
    this.reach();
    this.spend(userId, secret).verified = true;
  });
  sendRecovery: AccountServer["sendRecovery"] = async (email, url) => {
    this.reach();
    const user = Array.from(this.users.values()).find((u) => u.email === email);
    if (!user) throw new AccountServerError(404, "user_not_found");
    this.mail("reset", url, user.id);
  };
  confirmRecovery: AccountServer["confirmRecovery"] = async (
    userId,
    secret,
    password
  ) => {
    this.reach();
    this.spend(userId, secret).password = password;
  };
  gitHubSignInUrl: AccountServer["gitHubSignInUrl"] = (returnUrl, state) => {
    const back = new URL(returnUrl);
    back.searchParams.set("state", state);
    return `https://cloud.example.test/github?${new URLSearchParams({ success: back.toString() })}`;
  };
}

let server: FakeServer;
let kv: ReturnType<typeof mapKeyValue>;
let service: AccountService;
/** What is on disk, and the lock the running app holds in front of it. */
let secretKv: ReturnType<typeof mapKeyValue>;
let trackers: TrackerCredentials;
const linkAccount = vi.fn();
const openLink = vi.fn(async (_url: string) => {});
const host = {
  ensureListening: vi.fn(async () => {}),
  changed: vi.fn(),
  failed: vi.fn(),
  showWindow: vi.fn(),
  dropPendingTrackerSignIns: vi.fn(),
} satisfies AccountHost;

/** A launch of the app, reading what the last one kept. */
function launch(
  readConfig: () => typeof config | null = () => config
): AccountService {
  trackers = new TrackerCredentials(() => secretKv);
  const launched = new AccountService(
    readConfig,
    () => server,
    new AccountSessionStore(
      () => kv,
      (text) => `enc:${Buffer.from(text).toString("base64")}`,
      (text) => Buffer.from(text.slice(4), "base64").toString()
    ),
    { linkAccount },
    openLink,
    undefined,
    undefined,
    trackers
  );
  launched.attach(host);
  launched.start();
  return launched;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const stateSent = () =>
  new URL(
    new URL(openLink.mock.calls.at(-1)![0]).searchParams.get("success")!
  ).searchParams.get("state")!;
const lastEmail = () => server.outbox.at(-1)!.url.searchParams;

beforeEach(() => {
  vi.clearAllMocks();
  host.ensureListening.mockResolvedValue(undefined);
  server = new FakeServer();
  kv = mapKeyValue();
  secretKv = mapKeyValue();
  service = launch();
});

describe("without an account server", () => {
  it("is off, asks nobody to sign in, and refuses links", async () => {
    const off = launch(() => null);

    expect(off.state().status).toBe("off");
    expect(off.needsSignIn()).toBe(false);
    await expect(off.signIn("sam@x.test", "correct horse")).rejects.toThrow(
      "Sign-in is not set up in this build."
    );
    expect((await off.handleCallback("github", new URLSearchParams())).ok).toBe(
      false
    );
  });
});

describe("without secure storage", () => {
  it("says so before contacting the server, and keeps nothing", async () => {
    server.addUser();
    const locked = new AccountService(
      () => config,
      () => server,
      new AccountSessionStore(
        () => kv,
        () => {
          throw new Error("no secure storage");
        }
      ),
      { linkAccount },
      openLink
    );

    for (const attempt of [
      () => locked.signIn("sam@x.test", "correct horse"),
      () => locked.startGitHubSignIn(),
      () =>
        locked.signUp({
          name: "Ada",
          email: "ada@x.test",
          password: "long enough",
        }),
    ]) {
      await expect(attempt()).rejects.toThrow("no secure storage");
    }
    expect(server.tokens.size).toBe(0);
    expect(server.users.size).toBe(1);
    expect(openLink).not.toHaveBeenCalled();
    expect(kv.keys()).toEqual([]);
  });
});

describe("signing up with an email", () => {
  const signUp = () =>
    service.signUp({
      name: "Ada",
      email: " ada@x.test ",
      password: "long enough",
    });

  it("waits for the emailed link before the account counts as verified", async () => {
    expect(await signUp()).toMatchObject({
      status: "unverified",
      email: "ada@x.test",
    });
    expect(service.needsSignIn()).toBe(true);
    expect(linkAccount).not.toHaveBeenCalled();

    // Asking again changes nothing until the link is used
    expect((await service.refresh()).status).toBe("unverified");

    const result = await service.handleCallback("verify", lastEmail());

    expect(result.ok).toBe(true);
    expect(service.state().status).toBe("signed-in");
    expect(service.needsSignIn()).toBe(false);
    expect(host.showWindow).toHaveBeenCalled();
    expect(linkAccount).toHaveBeenCalledWith(
      expect.objectContaining({ email: "ada@x.test" })
    );
  });

  it("still accepts the link after a restart", async () => {
    await signUp();
    service = launch();
    expect(service.state().status).toBe("unverified");

    await service.handleCallback("verify", lastEmail());

    expect(service.state().status).toBe("signed-in");
  });

  it("sends the email again on request", async () => {
    await signUp();
    await service.resendVerification();

    expect(server.outbox.map((mail) => mail.kind)).toEqual([
      "verify",
      "verify",
    ]);
    expect(server.outbox[1].url.pathname).toBe("/auth/account/verify");
  });

  it("refuses a made-up link, and a link for another account", async () => {
    await signUp();
    const userId = lastEmail().get("userId")!;

    const forged = await service.handleCallback(
      "verify",
      new URLSearchParams({ userId, secret: "guess" })
    );
    expect(forged.ok).toBe(false);

    server.confirmVerification.mockClear();
    const other = await service.handleCallback(
      "verify",
      new URLSearchParams({ userId: "someone-else", secret: "guess" })
    );
    expect(other.ok).toBe(false);
    expect(server.confirmVerification).not.toHaveBeenCalled();
    expect(service.state().status).toBe("unverified");
  });

  it("does not create an account when the link could not come back", async () => {
    host.ensureListening.mockRejectedValue(new Error("Port 3000 is in use"));

    await expect(signUp()).rejects.toThrow("Port 3000 is in use");
    expect(server.users.size).toBe(0);
  });

  it("refuses a short password before asking the server", async () => {
    await expect(
      service.signUp({ name: "Ada", email: "a@x.test", password: "short" })
    ).rejects.toThrow("at least 8 characters");
    expect(server.users.size).toBe(0);
  });
});

describe("signing in with an email", () => {
  it("signs a verified account in and links the local profile", async () => {
    server.addUser();

    expect(await service.signIn("sam@x.test", "correct horse")).toEqual({
      status: "signed-in",
      name: "Sam",
      email: "sam@x.test",
      resetReady: false,
    });
    expect(linkAccount).toHaveBeenCalledWith(
      expect.objectContaining({ id: "sam" })
    );
  });

  it("holds an unverified account at the email step", async () => {
    server.addUser({ verified: false });

    const state = await service.signIn("sam@x.test", "correct horse");

    expect(state.status).toBe("unverified");
    expect(service.needsSignIn()).toBe(true);
    expect(linkAccount).not.toHaveBeenCalled();
  });

  it("refuses a wrong password and keeps nothing", async () => {
    server.addUser();

    await expect(service.signIn("sam@x.test", "wrong one")).rejects.toThrow(
      "Wrong email or password."
    );
    expect(service.state().status).toBe("signed-out");
    expect(kv.get("session")).toBeUndefined();
  });
});

describe("the kept session", () => {
  beforeEach(async () => {
    server.addUser();
    await service.signIn("sam@x.test", "correct horse");
  });

  it("is stored encrypted, and never shown to the window", () => {
    const stored = kv.get("session") as string;

    expect(stored).toMatch(/^enc:/);
    expect(stored).not.toContain("token-");
    const shown = JSON.stringify([service.state(), host.changed.mock.calls]);
    expect(shown).not.toContain("token-");
  });

  it("opens the app offline", async () => {
    server.offline = true;

    const restarted = launch();
    expect(restarted.state().status).toBe("signed-in");
    await settle();

    expect(restarted.state()).toMatchObject({
      status: "signed-in",
      email: "sam@x.test",
    });
    expect(launch().needsSignIn()).toBe(false);
  });

  it("does not verify an unverified account by being offline", async () => {
    server.users.get("sam")!.verified = false;
    await service.refresh();
    server.offline = true;

    expect(launch().state().status).toBe("unverified");
  });

  it("is dropped when the server ended it", async () => {
    server.tokens.clear();

    const restarted = launch();
    await settle();

    expect(restarted.state().status).toBe("signed-out");
    expect(kv.get("session")).toBeUndefined();
    expect(host.dropPendingTrackerSignIns).toHaveBeenCalledOnce();
    expect(host.changed).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "signed-out" })
    );
  });

  it("is not sent to a different Appwrite project", () => {
    const other = launch(() => ({ ...config, projectId: "p2" }));

    expect(other.state().status).toBe("signed-out");
  });

  it("is cleared by signing out, and stays cleared", async () => {
    expect((await service.signOut()).status).toBe("signed-out");

    expect(kv.get("session")).toBeUndefined();
    expect(host.dropPendingTrackerSignIns).toHaveBeenCalledOnce();
    expect(server.tokens.size).toBe(0);
    expect(launch().state().status).toBe("signed-out");
  });

  it("is cleared by signing out offline", async () => {
    server.offline = true;

    expect((await service.signOut()).status).toBe("signed-out");
    expect(kv.get("session")).toBeUndefined();
  });

  it("does not come back when a check finishes after signing out", async () => {
    const check = service.refresh();
    await service.signOut();
    await check;

    expect(service.state().status).toBe("signed-out");
    expect(kv.get("session")).toBeUndefined();
  });
});

describe("saved tracker sign-ins", () => {
  const plain = (text: string) => text;
  const tokens = () => new LocalConnectorSecrets(trackers, plain, plain);
  const zoho = () => new TrackerApps(() => trackers, plain, plain);
  const zohoApp = { clientId: "id", clientSecret: "secret" };
  const signIn = (email = "sam@x.test") =>
    service.signIn(email, "correct horse");

  const save = () => {
    tokens().set("c1", { accessToken: "fake-token" });
    zoho().setZoho(zohoApp);
  };
  const expectUsable = () => {
    expect(tokens().get("c1")).toEqual({ accessToken: "fake-token" });
    expect(zoho().getZoho()).toEqual(zohoApp);
    expect(trackers.keys().sort()).toEqual(["app:zoho", "c1"]);
  };
  const expectLocked = () => {
    expect(tokens().get("c1")).toEqual({});
    expect(zoho().getZoho()).toBeNull();
    expect(trackers.keys()).toEqual([]);
    expect(() => tokens().set("c1", {})).toThrow(TRACKERS_LOCKED);
    expect(() => tokens().remove("c1")).toThrow(TRACKERS_LOCKED);
    expect(() => zoho().setZoho(zohoApp)).toThrow(TRACKERS_LOCKED);
    expect(secretKv.get("c1")).toBeDefined();
  };
  const expectDeleted = () => {
    expect(secretKv.get("c1")).toBeUndefined();
    expect(secretKv.get("app:zoho")).toBeUndefined();
  };

  beforeEach(async () => {
    server.addUser();
    server.addUser({ id: "ada", email: "ada@x.test" });
    await signIn();
    save();
  });

  it("are locked by signing out and return to the same account", async () => {
    await service.signOut();
    expectLocked();

    await signIn();
    expectUsable();
  });

  it("are deleted when a different account signs in", async () => {
    await service.signOut();
    await signIn("ada@x.test");

    expectDeleted();
    expect(tokens().get("c1")).toEqual({});

    await service.signOut();
    await signIn();
    expectDeleted();
  });

  it("are deleted even when the different account is unverified", async () => {
    server.users.get("ada")!.verified = false;
    await service.signOut();
    await signIn("ada@x.test");

    expectDeleted();
  });

  it("stay locked after a restart while signed out", async () => {
    await service.signOut();
    service = launch();
    expectLocked();

    await signIn();
    expectUsable();
  });

  it("are usable after a restart while signed in, also offline", () => {
    server.offline = true;
    service = launch();

    expectUsable();
  });

  it("are locked when the server ended the session", async () => {
    server.tokens.clear();
    await service.refresh();
    expectLocked();

    await signIn();
    expectUsable();
  });

  it("are locked when the session is found expired at launch", async () => {
    const stored = kv.get("session") as string;
    const { session, ...project } = JSON.parse(
      Buffer.from(stored.slice(4), "base64").toString()
    );
    session.expiresAt = "2000-01-01T00:00:00.000Z";
    kv.set(
      "session",
      `enc:${Buffer.from(JSON.stringify({ ...project, session })).toString("base64")}`
    );

    // As saved before the owner was recorded: it is the kept session's
    secretKv.delete("account:owner");
    service = launch();

    expect(service.state().status).toBe("signed-out");
    expectLocked();
    await signIn();
    expectUsable();
  });

  it("saved before owners were recorded stay with the kept session", () => {
    secretKv.delete("account:owner");
    service = launch();

    expectUsable();
    expect(secretKv.get("account:owner")).toBe("sam");
  });

  it("with no owner and no kept session go to nobody", async () => {
    await service.signOut();
    secretKv.delete("account:owner");
    service = launch();
    await signIn();

    expectDeleted();
  });

  it("work in a build without sign-in, and then belong to no account", async () => {
    await service.signOut();
    launch(() => null);
    expectUsable();
    save();

    // Even the account whose session is still kept does not get them
    service = launch();
    await signIn();
    expectDeleted();
  });
});

describe("signing in with GitHub", () => {
  beforeEach(() => {
    server.addUser();
    server.gitHubTokens.set("t1:s1", "sam");
  });

  it("opens the browser and signs in with what comes back", async () => {
    await service.startGitHubSignIn();
    const result = await service.handleCallback(
      "github",
      new URLSearchParams({ state: stateSent(), tokenId: "t1", secret: "s1" })
    );

    expect(result.ok).toBe(true);
    expect(service.state().status).toBe("signed-in");
  });

  it("refuses a callback it did not start, without using its secret", async () => {
    const forged = { tokenId: "t1", secret: "s1" };

    // Nothing was started
    expect(
      (await service.handleCallback("github", new URLSearchParams(forged))).ok
    ).toBe(false);

    // Started, but the state is missing or wrong
    await service.startGitHubSignIn();
    for (const params of [forged, { ...forged, state: "f".repeat(64) }]) {
      const result = await service.handleCallback(
        "github",
        new URLSearchParams(params)
      );
      expect(result.ok).toBe(false);
    }

    expect(server.createTokenSession).not.toHaveBeenCalled();
    expect(service.state().status).toBe("signed-out");
    expect(host.showWindow).not.toHaveBeenCalled();
  });

  it("refuses the same callback a second time", async () => {
    await service.startGitHubSignIn();
    const params = new URLSearchParams({
      state: stateSent(),
      tokenId: "t1",
      secret: "s1",
    });
    await service.handleCallback("github", params);
    await service.signOut();

    expect((await service.handleCallback("github", params)).ok).toBe(false);
    expect(service.state().status).toBe("signed-out");
  });

  it("reports a sign-in that was cancelled on GitHub", async () => {
    await service.startGitHubSignIn();
    const result = await service.handleCallback(
      "github",
      new URLSearchParams({
        state: stateSent(),
        error: JSON.stringify({ type: "user_oauth2_provider_error" }),
      })
    );

    expect(result.ok).toBe(false);
    expect(host.failed).toHaveBeenCalledWith(
      "GitHub sign-in was cancelled or refused."
    );
  });
});

describe("resetting a password", () => {
  beforeEach(() => void server.addUser());

  it("takes the new password in the app after the link is opened", async () => {
    await service.requestPasswordReset("sam@x.test");
    await expect(service.resetPassword("brand new one")).rejects.toThrow(
      "Open the link"
    );

    expect((await service.handleCallback("reset", lastEmail())).ok).toBe(true);
    expect(service.state().resetReady).toBe(true);
    await expect(service.resetPassword("short")).rejects.toThrow(
      "at least 8 characters"
    );
    expect((await service.resetPassword("brand new one")).resetReady).toBe(
      false
    );

    expect((await service.signIn("sam@x.test", "brand new one")).status).toBe(
      "signed-in"
    );
  });

  it("refuses a reset link that was not asked for here", async () => {
    const link = new URLSearchParams({ userId: "sam", secret: "x" });
    expect((await service.handleCallback("reset", link)).ok).toBe(false);

    await service.requestPasswordReset("sam@x.test");
    link.set("state", "f".repeat(64));
    expect((await service.handleCallback("reset", link)).ok).toBe(false);
    expect(service.state().resetReady).toBe(false);
  });

  it("does not reveal that an email has no account", async () => {
    await expect(
      service.requestPasswordReset("nobody@x.test")
    ).resolves.toBeUndefined();
    expect(server.outbox).toEqual([]);
  });
});

describe("links arriving at the localhost server", () => {
  let web: http.Server;
  let base: string;
  const next = vi.fn((_req: unknown, res: http.ServerResponse) => {
    res.writeHead(404).end();
  });

  beforeEach(async () => {
    web = http.createServer(
      createAccountCallbackHandler(
        (kind, params) => service.handleCallback(kind, params),
        next
      )
    );
    await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  });

  afterEach(() => new Promise<void>((done) => web.close(() => done())));

  it("answers a forged GitHub callback with an error page", async () => {
    server.addUser();
    server.gitHubTokens.set("t1:s1", "sam");

    const response = await fetch(
      `${base}/auth/account/github?tokenId=t1&secret=s1&state=forged`
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("not started by SnapFlow");
    expect(service.state().status).toBe("signed-out");
  });

  it("shows server messages as text, not markup", async () => {
    await service.startGitHubSignIn();
    const error = JSON.stringify({ type: "x", message: "<script>1</script>" });

    const response = await fetch(
      `${base}/auth/account/github?${new URLSearchParams({ state: stateSent(), error })}`
    );

    expect(await response.text()).toContain("&lt;script&gt;");
  });

  it("leaves other paths to the connector sign-in", async () => {
    await fetch(`${base}/auth/zoho/callback?code=1`);

    expect(next).toHaveBeenCalledOnce();
  });
});
