/**
 * The tracker app details each user registers themselves (SnapFlow ships no
 * OAuth client secret), plus per-connector tokens. Both stay on this
 * computer, encrypted with the OS keychain.
 */

import { decryptSecret, encryptSecret } from "../utils/secret-box";
import {
  LocalConnectorSecrets,
  localSecretKeyValue,
  type KeyValue,
} from "./local-stores";
import type { ConnectorSecretStore } from "./stores";

export interface ZohoApp {
  clientId: string;
  clientSecret: string;
}

const ZOHO_APP_KEY = "app:zoho";
/** The account the stored credentials belong to; empty when no account does. */
const OWNER_KEY = "account:owner";

export const TRACKERS_LOCKED = "Sign in to SnapFlow first.";

/**
 * The stored tracker credentials, readable only while the account that saved
 * them is signed in, or always in a build without sign-in (ADR-0009). It stays
 * locked until the account service says which of the two applies.
 */
export class TrackerCredentials implements KeyValue {
  private access: "locked" | "account" | "no-sign-in" = "locked";

  constructor(private readonly kv: () => KeyValue = localSecretKeyValue) {}

  openWithoutSignIn(): void {
    this.access = "no-sign-in";
  }

  lock(): void {
    this.access = "locked";
  }

  /**
   * A session for this account began, or was restored at launch. Credentials
   * of anyone else are deleted before anything can read them.
   */
  signedIn(
    accountId: string,
    { verified, restored }: { verified: boolean; restored?: boolean }
  ): void {
    this.lock();
    const kv = this.kv();
    const owner = kv.get(OWNER_KEY);
    // No owner recorded: saved before owners were, when signing out deleted
    // the credentials, so they belong to a session that is still kept.
    const theirs =
      owner === accountId || (owner === undefined && restored && verified);
    if (!theirs) clearTrackerCredentials(kv);
    if (owner !== accountId) kv.set(OWNER_KEY, accountId);
    if (verified) this.access = "account";
  }

  get(key: string): unknown {
    return this.access === "locked" ? undefined : this.kv().get(key);
  }

  set(key: string, value: unknown): void {
    this.requireOpen();
    if (this.access === "no-sign-in") this.kv().set(OWNER_KEY, "");
    this.kv().set(key, value);
  }

  delete(key: string): void {
    this.requireOpen();
    this.kv().delete(key);
  }

  keys(): string[] {
    if (this.access === "locked") return [];
    return this.kv()
      .keys()
      .filter((key) => key !== OWNER_KEY);
  }

  private requireOpen(): void {
    if (this.access === "locked") throw new Error(TRACKERS_LOCKED);
  }
}

export const trackerCredentials = new TrackerCredentials();

export class TrackerApps {
  constructor(
    private readonly kv: () => KeyValue = () => trackerCredentials,
    private readonly encrypt: (text: string) => string = encryptSecret,
    private readonly decrypt: (text: string) => string = decryptSecret
  ) {}

  getZoho(): ZohoApp | null {
    const stored = this.kv().get(ZOHO_APP_KEY);
    if (typeof stored !== "string") return null;
    try {
      const app = JSON.parse(this.decrypt(stored)) as ZohoApp;
      return app.clientId && app.clientSecret ? app : null;
    } catch {
      return null;
    }
  }

  setZoho(app: ZohoApp): void {
    const clientId = app.clientId?.trim();
    const clientSecret = app.clientSecret?.trim();
    if (!clientId || !clientSecret) {
      throw new Error("Enter both the Zoho client ID and client secret.");
    }
    this.kv().set(
      ZOHO_APP_KEY,
      this.encrypt(JSON.stringify({ clientId, clientSecret }))
    );
  }

  clearZoho(): void {
    this.kv().delete(ZOHO_APP_KEY);
  }
}

export const trackerApps = new TrackerApps();

let secrets: ConnectorSecretStore | null = null;

export function connectorSecrets(): ConnectorSecretStore {
  secrets ??= new LocalConnectorSecrets(trackerCredentials);
  return secrets;
}

/** Forget every tracker token and the Zoho app details in the store. */
export function clearTrackerCredentials(kv: KeyValue): void {
  for (const key of kv.keys()) kv.delete(key);
}
