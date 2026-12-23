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

export class TrackerApps {
  constructor(
    private readonly kv: () => KeyValue = localSecretKeyValue,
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
  secrets ??= new LocalConnectorSecrets(localSecretKeyValue());
  return secrets;
}

/** Forget every tracker token and the Zoho app details on this computer. */
export function clearTrackerCredentials(kv = localSecretKeyValue()): void {
  for (const key of kv.keys()) kv.delete(key);
}
