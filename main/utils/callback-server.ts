/**
 * Localhost HTTP server that receives the GitHub and Zoho connector sign-in
 * redirects. The port is part of the redirect URI registered with each
 * provider, so another port cannot be substituted when it is taken.
 */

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
