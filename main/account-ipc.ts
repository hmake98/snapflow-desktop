/** The `account:*` IPC handlers, kept apart from `main.ts`. */

import electron from "electron";
import log from "electron-log";
import { accountService } from "./services/account";

interface AccountWindow {
  send(channel: string, ...args: unknown[]): void;
  show(): void;
  ensureListening(): Promise<void>;
  dropPendingTrackerSignIns(): void;
}

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

export function registerAccountIpc(window: AccountWindow): void {
  accountService.attach({
    ensureListening: () => window.ensureListening(),
    changed: (state) => window.send("account:changed", state),
    failed: (message) => window.send("account:error", message),
    showWindow: () => window.show(),
    dropPendingTrackerSignIns: () => window.dropPendingTrackerSignIns(),
  });

  const handle = (
    channel: string,
    run: (args: Record<string, unknown>) => unknown
  ) =>
    electron.ipcMain.handle(channel, async (_event, args) => {
      try {
        return { success: true, data: await run(args ?? {}) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.warn(`[IPC] ${channel}:`, message);
        return { success: false, error: message };
      }
    });

  handle("account:get", () => accountService.state());
  handle("account:sign-up", ({ name, email, password }) =>
    accountService.signUp({
      name: text(name),
      email: text(email),
      password: text(password),
    })
  );
  handle("account:sign-in", ({ email, password }) =>
    accountService.signIn(text(email), text(password))
  );
  handle("account:github-sign-in", () => accountService.startGitHubSignIn());
  handle("account:resend-verification", () =>
    accountService.resendVerification()
  );
  handle("account:refresh", () => accountService.refresh());
  handle("account:request-password-reset", ({ email }) =>
    accountService.requestPasswordReset(text(email))
  );
  handle("account:reset-password", ({ password }) =>
    accountService.resetPassword(text(password))
  );
  handle("account:sign-out", () => accountService.signOut());
}
