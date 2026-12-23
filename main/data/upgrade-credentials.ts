import log from "electron-log";
import {
  decryptLegacySecret,
  encryptSecret,
  isLegacySecret,
} from "../utils/secret-box";
import type { KeyValue } from "./local-stores";

/**
 * Re-encrypts credentials that earlier versions stored without the operating
 * system's secure storage. One that cannot be re-encrypted is deleted, and the
 * user signs in again: it must not stay readable on disk.
 */
export function upgradeStoredCredentials(stores: KeyValue[]): void {
  for (const store of stores) {
    for (const key of store.keys()) {
      const stored = store.get(key);
      if (!isLegacySecret(stored)) continue;
      try {
        store.set(key, encryptSecret(decryptLegacySecret(stored)));
      } catch (error) {
        store.delete(key);
        log.warn("[Secrets] Removed a weakly protected credential:", error);
      }
    }
  }
}
