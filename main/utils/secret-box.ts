/**
 * Encrypts small secrets at rest with electron.safeStorage (OS Keychain on
 * macOS, DPAPI on Windows, libsecret on Linux). Linux without a keyring falls
 * back to AES-256-GCM with a machine-derived key.
 */

import crypto from "crypto";
import { safeStorage, app } from "electron";
import log from "electron-log";

// Static salt — not secret, just entropy for Linux key derivation.
// Change this value to invalidate all previously derived keys on Linux.
const LINUX_FALLBACK_SALT = "snapflow-secure-config-v1";

/**
 * Derives a 32-byte AES key from machine-specific data.
 * This is NOT as strong as OS Keychain but prevents trivial plaintext exposure.
 */
function deriveMachineKey(): Buffer {
  const userDataPath = app.getPath("userData");
  return crypto
    .createHash("sha256")
    .update(userDataPath)
    .update(LINUX_FALLBACK_SALT)
    .digest();
}

function aesEncrypt(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12); // 96-bit IV for GCM
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  // Pack: iv (12) + authTag (16) + ciphertext
  const combined = Buffer.concat([iv, authTag, encrypted]);
  return combined.toString("base64");
}

function aesDecrypt(b64: string, key: Buffer): string {
  const combined = Buffer.from(b64, "base64");
  const iv = combined.subarray(0, 12);
  const authTag = combined.subarray(12, 28);
  const ciphertext = combined.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}

export function encryptSecret(plaintext: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(plaintext).toString("base64");
  }
  log.warn(
    "[SecretBox] safeStorage unavailable — using AES-256-GCM fallback (Linux headless)"
  );
  return "aes:" + aesEncrypt(plaintext, deriveMachineKey());
}

export function decryptSecret(stored: string): string {
  if (stored.startsWith("aes:")) {
    return aesDecrypt(stored.slice(4), deriveMachineKey());
  }
  return safeStorage.decryptString(Buffer.from(stored, "base64"));
}
