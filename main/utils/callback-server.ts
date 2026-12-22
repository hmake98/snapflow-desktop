/**
 * Localhost HTTP server that receives the Zoho connector sign-in redirect and
 * the account links (`account-callbacks.ts`).
 * The port is part of the redirect URI registered with the user's Zoho app,
 * so another port cannot be substituted when it is taken. The GitHub
 * connector signs in with its device flow and needs no redirect.
 */

import crypto from "crypto";
import http from "http";
import log from "electron-log";

export const CALLBACK_PORT = 3000;

export class CallbackServer {
  private server: http.Server | null = null;
  private starting: Promise<void> | null = null;

  constructor(
    private readonly listener: http.RequestListener,
    private readonly port = CALLBACK_PORT,
    private readonly host = "localhost"
  ) {}

  /** Resolves once listening; retries on each call after an earlier failure. */
  ensureListening(): Promise<void> {
    if (this.server) return Promise.resolve();

    this.starting ??= new Promise<void>((resolve, reject) => {
      const server = http.createServer(this.listener);
      const onStartError = (err: NodeJS.ErrnoException) => {
        log.error("[OAuth Server] Failed to listen:", err);
        reject(
          new Error(
            err.code === "EADDRINUSE"
              ? `Port ${this.port} is being used by another app, so SnapFlow cannot receive the sign-in response. Close that app and try again.`
              : `SnapFlow could not open port ${this.port} for sign-in: ${err.message}`
          )
        );
      };
      server.once("error", onStartError);
      server.listen(this.port, this.host, () => {
        server.off("error", onStartError);
        server.on("error", (err) => log.error("[OAuth Server] Error:", err));
        this.server = server;
        resolve();
      });
    }).finally(() => {
      this.starting = null;
    });

    return this.starting;
  }

  close(): void {
    this.server?.close();
    this.server = null;
  }
}

export type OAuthProvider = "zoho";

const STATE_TTL_MS = 10 * 60 * 1000;

/**
 * One pending sign-in per provider. A callback is accepted only when it
 * returns the state issued for the sign-in SnapFlow started.
 */
export class OAuthStates<P extends string = OAuthProvider> {
  private pending = new Map<P, { value: string; expiresAt: number }>();

  constructor(
    private readonly ttlMs = STATE_TTL_MS,
    private readonly now: () => number = Date.now
  ) {}

  issue(provider: P, ttlMs = this.ttlMs): string {
    const value = crypto.randomBytes(32).toString("hex");
    this.pending.set(provider, { value, expiresAt: this.now() + ttlMs });
    return value;
  }

  /** Forget a pending sign-in, so its callback is refused. */
  drop(provider: P): void {
    this.pending.delete(provider);
  }

  /** True once for the matching state; a wrong state leaves the sign-in pending. */
  consume(provider: P, state: string | null): boolean {
    const entry = this.pending.get(provider);
    if (!entry || !state) return false;
    if (entry.expiresAt < this.now()) {
      this.pending.delete(provider);
      return false;
    }
    const expected = Buffer.from(entry.value);
    const received = Buffer.from(state);
    if (
      expected.length !== received.length ||
      !crypto.timingSafeEqual(expected, received)
    ) {
      return false;
    }
    this.pending.delete(provider);
    return true;
  }
}

export function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ]!
  );
}

const CALLBACK_PATHS: Record<string, OAuthProvider> = {
  "/auth/zoho/callback": "zoho",
};

export function page(
  res: http.ServerResponse,
  status: number,
  heading: string,
  text: string
) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'",
  });
  res.end(
    `<html><body><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(text)}</p></body></html>`
  );
}

/**
 * Routes connector sign-in redirects to `onCallback` with the full callback
 * URL, after checking the state SnapFlow issued for that sign-in.
 */
export function createOAuthCallbackHandler(
  states: OAuthStates,
  onCallback: (provider: OAuthProvider, url: string) => void
): http.RequestListener {
  return (req, res) => {
    const url = new URL(req.url || "/", `http://localhost:${CALLBACK_PORT}`);
    const provider = CALLBACK_PATHS[url.pathname];
    if (!provider) {
      page(res, 404, "Not Found", "");
      return;
    }

    if (!states.consume(provider, url.searchParams.get("state"))) {
      log.warn(`[OAuth Server] Rejected ${provider} callback: state mismatch`);
      page(
        res,
        400,
        "Authorization Failed",
        "This sign-in was not started by SnapFlow or has expired. Start it again from SnapFlow."
      );
      return;
    }

    const error = url.searchParams.get("error");
    if (error) {
      log.warn(`[OAuth Server] ${provider} authorization error:`, error);
      page(res, 400, "Authorization Failed", error);
      onCallback(provider, url.toString());
      return;
    }

    if (!url.searchParams.get("code")) {
      page(res, 400, "Authorization Failed", "No authorization code received");
      return;
    }

    onCallback(provider, url.toString());
    page(
      res,
      200,
      "Authorization Successful",
      "You can close this window and return to SnapFlow."
    );
  };
}
