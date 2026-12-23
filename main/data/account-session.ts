/**
 * The signed-in session, kept on this computer as one value encrypted with
 * the OS keychain, so the user stays signed in across restarts and offline.
 */

import log from "electron-log";
import { decryptSecret, encryptSecret } from "../utils/secret-box";
import type { AppwriteConfig } from "../utils/dev-env";
import type { AccountUser, ServerSession } from "./account-server";
import { openKeyValue, type KeyValue } from "./local-stores";

export interface StoredSession extends ServerSession {
  user: AccountUser;
}

const KEY = "session";

let accountKv: KeyValue | null = null;

export function localAccountKeyValue(): KeyValue {
  accountKv ??= openKeyValue("snapflow-account");
  return accountKv;
}

export class AccountSessionStore {
  constructor(
    private readonly kv: () => KeyValue = localAccountKeyValue,
    private readonly encrypt: (text: string) => string = encryptSecret,
    private readonly decrypt: (text: string) => string = decryptSecret
  ) {}

  /** Throws a message for the user when a session could not be kept here. */
  requireStorage(): void {
    this.encrypt("");
  }

  /** Null when there is none, or it belongs to another Appwrite project. */
  get(config: AppwriteConfig): StoredSession | null {
    const stored = this.kv().get(KEY);
    if (typeof stored !== "string") return null;
    try {
      const { endpoint, projectId, session } = JSON.parse(
        this.decrypt(stored)
      ) as AppwriteConfig & { session: StoredSession };
      if (endpoint !== config.endpoint || projectId !== config.projectId) {
        return null;
      }
      return session?.token && session.user?.id ? session : null;
    } catch {
      log.warn("[Account] The stored session could not be read; sign in again");
      return null;
    }
  }

  set(config: AppwriteConfig, session: StoredSession): void {
    this.kv().set(KEY, this.encrypt(JSON.stringify({ ...config, session })));
  }

  clear(): void {
    this.kv().delete(KEY);
  }
}
