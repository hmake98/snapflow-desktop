/**
 * Encrypts small secrets at rest with electron.safeStorage (OS Keychain on
 * macOS, DPAPI on Windows, a keyring on Linux). Without secure storage nothing
 * is written: the caller gets an error the user can act on.
 */

import crypto from "crypto";
import { app, safeStorage } from "electron";

export const SECURE_STORAGE_UNAVAILABLE =
  "SnapFlow can't save sign-ins because this computer's secure storage is not available. Unlock or set up your system's keychain or keyring, restart SnapFlow, then try again.";

/** Earlier versions wrote this kind on Linux computers without a keyring. */
const LEGACY_PREFIX = "aes:";

export function isSecureStorageAvailable(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  // "basic_text" encrypts with a password that is the same on every computer.
  return (
    process.platform !== "linux" ||
    safeStorage.getSelectedStorageBackend() !== "basic_text"
  );
}

export function requireSecureStorage(): void {
  if (!isSecureStorageAvailable()) throw new Error(SECURE_STORAGE_UNAVAILABLE);
}

export function encryptSecret(plaintext: string): string {
  requireSecureStorage();
  try {
    return safeStorage.encryptString(plaintext).toString("base64");
  } catch (error) {
    throw new Error(SECURE_STORAGE_UNAVAILABLE, { cause: error });
  }
}

export function decryptSecret(stored: string): string {
  requireSecureStorage();
  return safeStorage.decryptString(Buffer.from(stored, "base64"));
}

/** True for a value whose key can be worked out from the data folder's path. */
export function isLegacySecret(stored: unknown): stored is string {
  return typeof stored === "string" && stored.startsWith(LEGACY_PREFIX);
}

export function decryptLegacySecret(stored: string): string {
  const key = crypto
    .createHash("sha256")
    .update(app.getPath("userData"))
    .update("snapflow-secure-config-v1")
    .digest();
  // Packed as iv (12) + authTag (16) + ciphertext
  const packed = Buffer.from(stored.slice(LEGACY_PREFIX.length), "base64");
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    packed.subarray(0, 12)
  );
  decipher.setAuthTag(packed.subarray(12, 28));
  return Buffer.concat([
    decipher.update(packed.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}
