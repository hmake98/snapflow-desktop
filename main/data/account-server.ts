/**
 * The account server, behind an interface so tests can fake it. The real one
 * is Appwrite's REST API, called from the main process.
 *
 * The Appwrite web SDK is not used: outside a browser it gives no access to
 * the session it creates (the session arrives only as a cookie), so it could
 * not be kept encrypted across restarts. See ADR-0009.
 */

import type { AppwriteConfig } from "../utils/dev-env";

export interface AccountUser {
  id: string;
  name: string;
  email: string;
  verified: boolean;
}

export interface ServerSession {
  /** Authenticates later requests. Never leaves the main process. */
  token: string;
  /** ISO date */
  expiresAt: string;
}

export interface AccountServer {
  signUp(input: {
    userId: string;
    name: string;
    email: string;
    password: string;
  }): Promise<void>;
  createEmailSession(email: string, password: string): Promise<ServerSession>;
  /** Exchange what a finished GitHub sign-in returned for a session. */
  createTokenSession(tokenId: string, secret: string): Promise<ServerSession>;
  deleteSession(token: string): Promise<void>;
  getUser(token: string): Promise<AccountUser>;
  sendVerification(token: string, returnUrl: string): Promise<void>;
  confirmVerification(userId: string, secret: string): Promise<void>;
  sendRecovery(email: string, returnUrl: string): Promise<void>;
  confirmRecovery(
    userId: string,
    secret: string,
    password: string
  ): Promise<void>;
  /** The page to open in the browser; it redirects to `returnUrl`. */
  gitHubSignInUrl(returnUrl: string, state: string): string;
}

const MESSAGES: Record<string, string> = {
  user_invalid_credentials: "Wrong email or password.",
  user_already_exists:
    "There is already an account with this email. Sign in the way you did before.",
  user_blocked: "This account has been blocked.",
  user_password_reset_required:
    "This account needs a new password. Choose “Forgot password?” to set one.",
  user_more_factors_required:
    "This account uses two-step sign-in, which SnapFlow does not support yet.",
  user_invalid_token:
    "This link is not valid, has expired, or was already used. Ask for a new one.",
  general_rate_limit_exceeded:
    "Too many attempts. Wait a while, then try again.",
  user_oauth2_provider_error: "GitHub sign-in was cancelled or refused.",
};

function describe(status: number, type: string, message: string): string {
  if (status === 0) {
    return "SnapFlow could not reach the account server. Check your internet connection and try again.";
  }
  if (MESSAGES[type]) return MESSAGES[type];
  if (status >= 500 || !message) {
    return "The account server had a problem. Try again later.";
  }
  return message.replace(/^Invalid `\w+` param: /, "");
}

export class AccountServerError extends Error {
  constructor(
    /** HTTP status, or 0 when the server could not be reached. */
    readonly status: number,
    readonly type = "",
    message = ""
  ) {
    super(describe(status, type, message));
    this.name = "AccountServerError";
    // The app is compiled to ES5, where extending Error loses the subclass.
    Object.setPrototypeOf(this, AccountServerError.prototype);
  }

  /**
   * The server itself refused the session. Being offline, or an answer from
   * something in between such as a proxy, does not count.
   */
  get endsSession(): boolean {
    return (this.status === 401 && !!this.type) || this.type === "user_blocked";
  }
}

const TIMEOUT_MS = 20_000;

/** The API version whose response shapes this file reads. */
const RESPONSE_FORMAT = "2.7.2";

type Json = Record<string, unknown>;

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

export class AppwriteAccountServer implements AccountServer {
  constructor(
    private readonly config: AppwriteConfig,
    private readonly request: typeof fetch = fetch
  ) {}

  private async call(
    method: string,
    path: string,
    { token, body }: { token?: string; body?: Json } = {}
  ): Promise<{ response: Response; data: Json }> {
    let response: Response;
    let raw: string;
    try {
      response = await this.request(`${this.config.endpoint}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Appwrite-Project": this.config.projectId,
          "X-Appwrite-Response-Format": RESPONSE_FORMAT,
          ...(token ? { "X-Appwrite-Session": token } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        // A redirect would carry the session header to another host.
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      raw = await response.text();
    } catch {
      throw new AccountServerError(0);
    }

    let data: Json | null = null;
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === "object") data = parsed as Json;
    } catch {
      // Not from the account server
    }
    if (!response.ok) {
      throw new AccountServerError(
        response.status,
        text(data?.type),
        text(data?.message)
      );
    }
    // For example a Wi-Fi login page answering in the server's place.
    if (!data) throw new AccountServerError(0);
    return { response, data };
  }

  private session(response: Response, data: Json): ServerSession {
    const token =
      this.tokenFromCookies(response.headers.getSetCookie()) ||
      this.tokenFromFallback(response.headers.get("X-Fallback-Cookies"));
    const expiresAt = text(data.expire);
    if (!token || Number.isNaN(Date.parse(expiresAt))) {
      throw new AccountServerError(502);
    }
    return { token, expiresAt };
  }

  private get cookieName(): string {
    return `a_session_${this.config.projectId}`;
  }

  private tokenFromCookies(cookies: string[]): string {
    for (const cookie of cookies) {
      const [pair] = cookie.split(";", 1);
      const split = pair.indexOf("=");
      const name = pair.slice(0, split).trim();
      if (name === this.cookieName || name === `${this.cookieName}_legacy`) {
        return decodeURIComponent(pair.slice(split + 1).trim());
      }
    }
    return "";
  }

  private tokenFromFallback(header: string | null): string {
    try {
      return text(JSON.parse(header ?? "{}")?.[this.cookieName]);
    } catch {
      return "";
    }
  }

  async signUp(input: {
    userId: string;
    name: string;
    email: string;
    password: string;
  }): Promise<void> {
    await this.call("POST", "/account", { body: input });
  }

  async createEmailSession(
    email: string,
    password: string
  ): Promise<ServerSession> {
    const { response, data } = await this.call(
      "POST",
      "/account/sessions/email",
      { body: { email, password } }
    );
    return this.session(response, data);
  }

  async createTokenSession(
    tokenId: string,
    secret: string
  ): Promise<ServerSession> {
    const { response, data } = await this.call(
      "POST",
      "/account/sessions/token",
      { body: { tokenId, secret } }
    );
    return this.session(response, data);
  }

  async deleteSession(token: string): Promise<void> {
    await this.call("DELETE", "/account/sessions/current", { token });
  }

  async getUser(token: string): Promise<AccountUser> {
    const { data } = await this.call("GET", "/account", { token });
    const id = text(data.$id);
    if (!id) throw new AccountServerError(0);
    return {
      id,
      name: text(data.name),
      email: text(data.email),
      verified: data.emailVerification === true,
    };
  }

  async sendVerification(token: string, returnUrl: string): Promise<void> {
    await this.call("POST", "/account/verifications/email", {
      token,
      body: { url: returnUrl },
    });
  }

  async confirmVerification(userId: string, secret: string): Promise<void> {
    await this.call("PUT", "/account/verifications/email", {
      body: { userId, secret },
    });
  }

  async sendRecovery(email: string, returnUrl: string): Promise<void> {
    await this.call("POST", "/account/recovery", {
      body: { email, url: returnUrl },
    });
  }

  async confirmRecovery(
    userId: string,
    secret: string,
    password: string
  ): Promise<void> {
    await this.call("PUT", "/account/recovery", {
      body: { userId, secret, password },
    });
  }

  gitHubSignInUrl(returnUrl: string, state: string): string {
    const url = new URL(`${this.config.endpoint}/account/tokens/oauth2/github`);
    url.searchParams.set("project", this.config.projectId);
    const back = new URL(returnUrl);
    back.searchParams.set("state", state);
    url.searchParams.set("success", back.toString());
    url.searchParams.set("failure", back.toString());
    return url.toString();
  }
}
