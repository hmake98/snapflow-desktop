/**
 * Sign-in with an account on the Appwrite project (ADR-0009). The account
 * says who is using the app; snaps, workspaces and connectors stay on this
 * computer under the local profile (`profile.ts`). Without an Appwrite
 * project in the build, the status is `off` and nothing here runs.
 */

import { randomUUID } from "crypto";
import log from "electron-log";
import type { AccountState } from "../../renderer/types";
import {
  AccountServerError,
  AppwriteAccountServer,
  type AccountServer,
  type ServerSession,
} from "../data/account-server";
import {
  AccountSessionStore,
  type StoredSession,
} from "../data/account-session";
import { trackerCredentials } from "../data/tracker-apps";
import { CALLBACK_PORT, OAuthStates } from "../utils/callback-server";
import { appwriteConfig, type AppwriteConfig } from "../utils/dev-env";
import { openWebLink } from "../utils/external-links";
import { profileService } from "./profile";

export type AccountCallback = "github" | "verify" | "reset";

/** What the browser tab says after a link brought the user back. */
export interface CallbackResult {
  ok: boolean;
  heading: string;
  text: string;
}

/** What the service needs from the running app. */
export interface AccountHost {
  /** Resolves once links back to this computer can be received. */
  ensureListening(): Promise<void>;
  changed(state: AccountState): void;
  /** Something the user started in the browser went wrong. */
  failed(message: string): void;
  showWindow(): void;
  /** Abandon tracker sign-ins that have not been saved yet. */
  dropPendingTrackerSignIns(): void;
}

const RESET_LINK_TTL_MS = 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 8;

const callbackUrl = (kind: AccountCallback): string =>
  `http://localhost:${CALLBACK_PORT}/auth/account/${kind}`;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const refused = (text: string): CallbackResult => ({
  ok: false,
  heading: "Link Not Accepted",
  text,
});

const NOT_STARTED_HERE =
  "This was not started by SnapFlow or has expired. Start it again from SnapFlow.";

/** Appwrite describes a failed sign-in as JSON in the `error` parameter. */
function providerError(raw: string): string {
  try {
    const { type, message } = JSON.parse(raw);
    return new AccountServerError(400, String(type), String(message ?? ""))
      .message;
  } catch {
    return "GitHub sign-in did not finish. Try again.";
  }
}

function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`
    );
  }
}

function checkEmail(email: string): string {
  const trimmed = email.trim();
  if (!trimmed) throw new Error("Enter your email address.");
  return trimmed;
}

export class AccountService {
  private session: StoredSession | null = null;
  private recovery: { userId: string; secret: string } | null = null;
  private host: AccountHost | null = null;

  constructor(
    private readonly readConfig: () => AppwriteConfig | null = appwriteConfig,
    private readonly connect: (config: AppwriteConfig) => AccountServer = (
      config
    ) => new AppwriteAccountServer(config),
    private readonly sessions = new AccountSessionStore(),
    private readonly profile: Pick<
      typeof profileService,
      "linkAccount"
    > = profileService,
    private readonly openLink: (url: string) => Promise<void> = openWebLink,
    private readonly states = new OAuthStates<"github" | "reset">(),
    private readonly now: () => number = Date.now,
    private readonly trackers: Pick<
      typeof trackerCredentials,
      "signedIn" | "lock" | "openWithoutSignIn"
    > = trackerCredentials
  ) {}

  attach(host: AccountHost): void {
    this.host = host;
  }

  /**
   * Restore the kept session. Does not wait for the server, so a signed-in
   * user can open the app offline.
   */
  start(): void {
    const config = this.readConfig();
    if (!config) {
      this.trackers.openWithoutSignIn();
      return;
    }
    const stored = this.sessions.get(config);
    if (!stored) return;
    this.trackers.signedIn(stored.user.id, {
      verified: stored.user.verified,
      restored: true,
    });
    if (Date.parse(stored.expiresAt) <= this.now()) {
      this.forget();
      return;
    }
    this.session = stored;
    this.linkProfile();
    this.refresh().catch((error) =>
      log.warn("[Account] Using the kept session:", messageOf(error))
    );
  }

  state(): AccountState {
    const user = this.session?.user;
    return {
      status: !this.readConfig()
        ? "off"
        : !user
          ? "signed-out"
          : user.verified
            ? "signed-in"
            : "unverified",
      name: user?.name ?? "",
      email: user?.email ?? "",
      resetReady: this.recovery !== null,
    };
  }

  /** True while the sign-in screen stands in front of the app. */
  needsSignIn(): boolean {
    const { status } = this.state();
    return status === "signed-out" || status === "unverified";
  }

  private get config(): AppwriteConfig {
    const config = this.readConfig();
    if (!config) throw new Error("Sign-in is not set up in this build.");
    return config;
  }

  private get server(): AccountServer {
    return this.connect(this.config);
  }

  private get listening(): Promise<void> {
    return this.host?.ensureListening() ?? Promise.resolve();
  }

  private announce(): AccountState {
    const state = this.state();
    this.host?.changed(state);
    return state;
  }

  private linkProfile(): void {
    const user = this.session?.user;
    if (!user?.verified) return;
    try {
      this.profile.linkAccount(user);
    } catch (error) {
      log.error("[Account] Could not link the local profile:", error);
    }
  }

  private keep(session: StoredSession): AccountState {
    this.trackers.signedIn(session.user.id, {
      verified: session.user.verified,
    });
    this.sessions.set(this.config, session);
    this.session = session;
    this.linkProfile();
    return this.announce();
  }

  private forget(): AccountState {
    this.trackers.lock();
    this.host?.dropPendingTrackerSignIns();
    this.session = null;
    this.recovery = null;
    this.states.drop("github");
    this.states.drop("reset");
    this.sessions.clear();
    return this.announce();
  }

  /** Load who the new session belongs to, then keep it. */
  private async begin(session: ServerSession): Promise<AccountState> {
    const server = this.server;
    try {
      const user = await server.getUser(session.token);
      this.states.drop("github");
      this.states.drop("reset");
      this.recovery = null;
      return this.keep({ ...session, user });
    } catch (error) {
      await server.deleteSession(session.token).catch(() => undefined);
      throw error;
    }
  }

  async signUp(input: {
    name: string;
    email: string;
    password: string;
  }): Promise<AccountState> {
    const email = checkEmail(input.email);
    checkPassword(input.password);
    const server = this.server;
    this.sessions.requireStorage();
    await this.listening;
    await server.signUp({
      userId: randomUUID(),
      name: input.name.trim(),
      email,
      password: input.password,
    });
    await this.signIn(email, input.password);
    return this.resendVerification();
  }

  async signIn(email: string, password: string): Promise<AccountState> {
    const address = checkEmail(email);
    if (!password) throw new Error("Enter your password.");
    const server = this.server;
    this.sessions.requireStorage();
    return this.begin(await server.createEmailSession(address, password));
  }

  /** Continues in the browser and comes back through `handleCallback`. */
  async startGitHubSignIn(): Promise<void> {
    const server = this.server;
    this.sessions.requireStorage();
    await this.listening;
    await this.openLink(
      server.gitHubSignInUrl(callbackUrl("github"), this.states.issue("github"))
    );
  }

  async resendVerification(): Promise<AccountState> {
    const session = this.session;
    if (!session) throw new Error("Sign in first.");
    if (!session.user.verified) {
      await this.listening;
      try {
        await this.server.sendVerification(
          session.token,
          callbackUrl("verify")
        );
      } catch (error) {
        const alreadyVerified =
          error instanceof AccountServerError &&
          error.type === "user_email_already_verified";
        if (!alreadyVerified) throw error;
        return this.refresh();
      }
    }
    return this.state();
  }

  /** Ask the server about the account; a refused session signs out here. */
  async refresh(): Promise<AccountState> {
    const session = this.session;
    if (!session) return this.state();
    const isCurrent = () => this.session?.token === session.token;
    try {
      const user = await this.server.getUser(session.token);
      return isCurrent() ? this.keep({ ...session, user }) : this.state();
    } catch (error) {
      if (!(error instanceof AccountServerError && error.endsSession)) {
        throw error;
      }
      log.warn("[Account] The session was ended by the server");
      return isCurrent() ? this.forget() : this.state();
    }
  }

  /** Says nothing about whether the email has an account. */
  async requestPasswordReset(email: string): Promise<void> {
    const address = checkEmail(email);
    const server = this.server;
    await this.listening;
    const url = new URL(callbackUrl("reset"));
    url.searchParams.set(
      "state",
      this.states.issue("reset", RESET_LINK_TTL_MS)
    );
    try {
      await server.sendRecovery(address, url.toString());
    } catch (error) {
      const unknownEmail =
        error instanceof AccountServerError && error.type === "user_not_found";
      if (!unknownEmail) throw error;
    }
  }

  async resetPassword(password: string): Promise<AccountState> {
    const recovery = this.recovery;
    if (!recovery) {
      throw new Error("Open the link in the password reset email first.");
    }
    checkPassword(password);
    try {
      await this.server.confirmRecovery(
        recovery.userId,
        recovery.secret,
        password
      );
    } catch (error) {
      // A refused password can be tried again; a used-up link cannot.
      if (
        error instanceof AccountServerError &&
        error.type === "user_invalid_token"
      ) {
        this.recovery = null;
        this.announce();
      }
      throw error;
    }
    this.recovery = null;
    return this.announce();
  }

  /**
   * Sign out on this computer first, so it works offline, then end the
   * session on the server. Tracker sign-ins are kept but locked until this
   * account signs in again; the local profile, its snaps and the connectors
   * themselves are untouched.
   */
  async signOut(): Promise<AccountState> {
    const token = this.session?.token;
    const state = this.forget();
    if (token) {
      await this.server
        .deleteSession(token)
        .catch((error) =>
          log.warn("[Account] Session not ended on server:", messageOf(error))
        );
    }
    return state;
  }

  /** A link or redirect reached this computer. Anything may have sent it. */
  async handleCallback(
    kind: AccountCallback,
    params: URLSearchParams
  ): Promise<CallbackResult> {
    if (!this.readConfig()) return refused(NOT_STARTED_HERE);
    try {
      if (kind === "github") return await this.finishGitHubSignIn(params);
      if (kind === "verify") return await this.finishVerification(params);
      return this.openPasswordReset(params);
    } catch (error) {
      const message = messageOf(error);
      log.warn(`[Account] ${kind} link failed:`, message);
      this.host?.failed(message);
      return refused(message);
    }
  }

  private async finishGitHubSignIn(
    params: URLSearchParams
  ): Promise<CallbackResult> {
    if (!this.states.consume("github", params.get("state"))) {
      log.warn("[Account] Refused a GitHub callback: state mismatch");
      return refused(NOT_STARTED_HERE);
    }
    const error = params.get("error");
    if (error) throw new Error(providerError(error));
    const tokenId = params.get("tokenId") || params.get("userId");
    const secret = params.get("secret");
    if (!tokenId || !secret) throw new Error(providerError(""));

    await this.begin(await this.server.createTokenSession(tokenId, secret));
    this.host?.showWindow();
    return {
      ok: true,
      heading: "Signed In",
      text: "You can close this window and return to SnapFlow.",
    };
  }

  /**
   * The link carries no state because it stays valid for days and across
   * restarts. Only the signed-in account's own link is accepted, and only the
   * server can say whether its secret is genuine.
   */
  private async finishVerification(
    params: URLSearchParams
  ): Promise<CallbackResult> {
    const userId = params.get("userId");
    const secret = params.get("secret");
    const session = this.session;
    if (!userId || !secret || session?.user.id !== userId) {
      log.warn("[Account] Refused a verification link for another account");
      return refused(
        "Sign in to SnapFlow with the account this email was sent to, then open the link again."
      );
    }
    if (!session.user.verified) {
      await this.server.confirmVerification(userId, secret);
      if (this.session?.token !== session.token) {
        return refused("The email is confirmed. Sign in to SnapFlow.");
      }
      this.keep({ ...session, user: { ...session.user, verified: true } });
    }
    this.host?.showWindow();
    return {
      ok: true,
      heading: "Email Confirmed",
      text: "You can close this window and return to SnapFlow.",
    };
  }

  private openPasswordReset(params: URLSearchParams): CallbackResult {
    if (!this.states.consume("reset", params.get("state"))) {
      log.warn("[Account] Refused a password reset link: state mismatch");
      return refused(NOT_STARTED_HERE);
    }
    const userId = params.get("userId");
    const secret = params.get("secret");
    if (!userId || !secret) return refused(NOT_STARTED_HERE);
    this.recovery = { userId, secret };
    this.announce();
    this.host?.showWindow();
    return {
      ok: true,
      heading: "Almost Done",
      text: "Return to SnapFlow to choose a new password.",
    };
  }
}

export const accountService = new AccountService();
