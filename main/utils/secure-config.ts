/**
 * Secure Environment Configuration
 *
 * Manages encrypted storage of sensitive secrets using electron.safeStorage
 * (OS Keychain on macOS, DPAPI on Windows, libsecret on Linux).
 *
 * Flow:
 *   Dev with a project-root `.env` that sets any of these keys: read it on
 *     every launch → encrypt into electron-store → use those values.
 *   Dev without a `.env`: run `npm run seed-secrets` once — it prompts on the
 *     terminal and encrypts straight into electron-store.
 *   Prod, first launch or an update that ships one: read plaintext bootstrap
 *     JSON (CI or `npm run build:pack` generated, gitignored, never
 *     committed) → encrypt via safeStorage → store in electron-store, its
 *     values replacing stored ones → delete bootstrap file.
 *   Otherwise: decrypt from electron-store.
 *   The service-role key is development-only; packaged apps never load it.
 *   Linux without a keyring: fall back to AES-256-GCM with a machine-derived
 *     key.
 *
 * Bootstrap file is never bundled into .asar; it sits outside in extraResources
 * and is deleted after first successful encryption.
 */

import path from "path";
import fs from "fs";
import readline from "readline";
import { app } from "electron";
import Store from "electron-store";
import log from "electron-log";
import { decryptSecret, encryptSecret } from "./secret-box";

// ─── Types ────────────────────────────────────────────────────────────────────

interface SecureConfigStore {
  [key: string]: string; // key → base64-encoded encrypted buffer
}

// ─── Constants ────────────────────────────────────────────────────────────────

// All keys that must be present in both bootstrap and store.
export const SECRET_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
] as const;

// Server-only credentials: read from a local `.env` or seed in development,
// never from a packaged app's bootstrap file or store.
export const DEV_ONLY_SECRET_KEYS = ["SUPABASE_SERVICE_ROLE_KEY"] as const;

// Features that degrade gracefully when absent (Zoho sync is disabled in the UI).
export const OPTIONAL_SECRET_KEYS = [
  "ZOHO_CLIENT_ID",
  "ZOHO_CLIENT_SECRET",
] as const;

const isOptional = (key: string) =>
  (OPTIONAL_SECRET_KEYS as readonly string[]).includes(key) ||
  (DEV_ONLY_SECRET_KEYS as readonly string[]).includes(key);

function allowedKeys(): string[] {
  return [
    ...SECRET_KEYS,
    ...OPTIONAL_SECRET_KEYS,
    ...(app.isPackaged ? [] : DEV_ONLY_SECRET_KEYS),
  ];
}

// ─── electron-store ───────────────────────────────────────────────────────────

const secureStore = new Store<SecureConfigStore>({
  name: "snapflow-secure-config",
  defaults: {},
});

// ─── Core logic ───────────────────────────────────────────────────────────────

function getBootstrapPath(): string {
  return path.join(process.resourcesPath, "app-bootstrap.json");
}

/**
 * Attempt to decrypt all secrets from the electron-store.
 * Returns a record of key → plaintext if ALL keys are present and decrypt successfully.
 * Returns null if any key is missing or decryption fails.
 */
function tryLoadFromStore(): Record<string, string> | null {
  try {
    const result: Record<string, string> = {};
    for (const key of SECRET_KEYS) {
      const stored = (secureStore as any).get(key);
      if (!stored) return null;
      result[key] = decryptSecret(stored as string);
    }
    for (const key of allowedKeys().filter(isOptional)) {
      const stored = (secureStore as any).get(key);
      if (stored) result[key] = decryptSecret(stored as string);
    }
    return result;
  } catch (err) {
    log.warn("[SecureConfig] Failed to decrypt from store:", err);
    return null;
  }
}

/**
 * Dev-only: parse the project-root `.env` (no dotenv dependency). Lets local
 * dev work without running `seed-secrets` first; values are then encrypted
 * into the store like any other source.
 */
function readDevEnvFile(): Record<string, string> | null {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return null;
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, "utf-8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

/**
 * Read and validate the bootstrap JSON file.
 * Returns the parsed object or throws if file is missing/invalid.
 */
function readBootstrapFile(): Record<string, string> {
  const bootstrapPath = getBootstrapPath();
  if (!fs.existsSync(bootstrapPath)) {
    throw new Error(`Bootstrap file not found at: ${bootstrapPath}`);
  }
  let raw: string;
  try {
    raw = fs.readFileSync(bootstrapPath, "utf-8");
  } catch (err) {
    throw new Error(`Failed to read bootstrap file: ${err}`, { cause: err });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    // Do NOT delete the file — preserve for debugging.
    throw new Error(
      `Bootstrap file at ${bootstrapPath} contains invalid JSON: ${err}`,
      { cause: err }
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Bootstrap file must be a JSON object");
  }
  return parsed as Record<string, string>;
}

/**
 * Encrypt all bootstrap secrets and persist to electron-store.
 */
function encryptAndStore(secrets: Record<string, string>): void {
  for (const key of allowedKeys()) {
    const value = secrets[key];
    if (!value) {
      if (isOptional(key)) {
        (secureStore as any).delete(key);
      } else {
        log.warn(`[SecureConfig] Bootstrap missing key: ${key}`);
      }
      continue;
    }
    (secureStore as any).set(key, encryptSecret(value));
  }
}

/**
 * Safely delete the bootstrap file.
 */
function deleteBootstrapFile(): void {
  const bootstrapPath = getBootstrapPath();
  try {
    if (fs.existsSync(bootstrapPath)) {
      fs.unlinkSync(bootstrapPath);
    }
  } catch (err) {
    log.warn("[SecureConfig] Could not delete bootstrap file:", err);
    // Non-fatal — the next launch reads the same values from it again.
  }
}

/**
 * Apply a secrets record to process.env.
 */
function applyToEnv(secrets: Record<string, string>): void {
  for (const key of allowedKeys()) {
    const value = secrets[key];
    if (value) process.env[key] = value;
  }
}

export interface EnvStatus {
  source: "keychain" | "bootstrap" | "dev-env-file" | "none";
  nodeEnv: string;
  loaded: Record<string, boolean>;
  missing: string[];
  missingOptional: string[];
}

let envSource: EnvStatus["source"] = "none";

export function getEnvStatus(): EnvStatus {
  const loaded: Record<string, boolean> = {};
  for (const key of allowedKeys()) loaded[key] = !!process.env[key];
  return {
    source: envSource,
    nodeEnv: process.env.NODE_ENV ?? "(unset)",
    loaded,
    missing: SECRET_KEYS.filter((k) => !loaded[k]),
    missingOptional: OPTIONAL_SECRET_KEYS.filter((k) => !loaded[k]),
  };
}

// ─── Public API ───────────────────────────────────────────────────────────────

class SecureConfig {
  /**
   * Must be called after app.whenReady().
   *
   * Flow:
   *   1. Dev with a `.env` that sets any key → use it (refreshing the store).
   *   2. A bootstrap file, as shipped with an install or update → encrypt into
   *      the store (its values replace stored ones) → delete the file.
   *   3. Load from the encrypted store.
   */
  async initialize(): Promise<void> {
    // Dev: a project .env is the source of truth and overrides (and refreshes)
    // whatever an earlier seed left in the keychain, so edits take effect.
    const devEnv = app.isPackaged ? null : readDevEnvFile();
    if (devEnv && allowedKeys().some((k) => devEnv[k])) {
      encryptAndStore(devEnv);
      applyToEnv(devEnv);
      envSource = "dev-env-file";
      return;
    }

    if (app.isPackaged) {
      for (const key of DEV_ONLY_SECRET_KEYS) (secureStore as any).delete(key);
    }

    let bootstrapSecrets: Record<string, string> | null = null;
    if (fs.existsSync(getBootstrapPath())) {
      try {
        bootstrapSecrets = readBootstrapFile();
        encryptAndStore(bootstrapSecrets);
        deleteBootstrapFile();
      } catch (err) {
        log.warn("[SecureConfig] Could not use bootstrap file:", err);
      }
    }

    const fromStore = tryLoadFromStore();
    if (fromStore) {
      applyToEnv(fromStore);
      envSource = bootstrapSecrets ? "bootstrap" : "keychain";
      return;
    }

    if (bootstrapSecrets) {
      applyToEnv(bootstrapSecrets);
      envSource = "bootstrap";
      return;
    }

    // No bootstrap file (normal in local dev), no dev `.env`, and nothing
    // usable in the encrypted store yet.
    log.warn(
      "[SecureConfig] No bootstrap file and no secrets in encrypted store."
    );
    log.warn(
      '[SecureConfig] Run "npm run seed-secrets" once to store credentials in the OS keychain.'
    );
    log.warn(
      "[SecureConfig] Supabase and OAuth features will be unavailable until then."
    );
  }

  /**
   * One-time interactive setup for local development.
   * Prompts for each secret on the terminal (masked input), encrypts them via
   * safeStorage (OS keychain), and writes them straight to electron-store —
   * no plaintext file is ever created. Run via `npm run seed-secrets`.
   */
  async seedInteractive(): Promise<void> {
    console.log("\nSnapFlow secure config — one-time local secret setup");
    console.log(
      "Values are encrypted via the OS keychain and never written to disk in plaintext.\n"
    );

    const secrets: Record<string, string> = {};

    for (const key of allowedKeys()) {
      const optional = isOptional(key);
      secrets[key] = await promptMasked(
        `${key}${optional ? " (optional, Enter to skip)" : ""}: `
      );
    }

    encryptAndStore(secrets);
    console.log(
      "\nStored. You can delete any local .env file now — it is no longer read."
    );
  }
}

/**
 * Prompts on stdin with the typed characters masked as `*`.
 * Standard readline trick: the first _writeToOutput call is the prompt text
 * itself (left as-is), every call after that is a keystroke echo (masked).
 */
function promptMasked(query: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    let promptWritten = false;
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput =
      (stringToWrite: string) => {
        if (!promptWritten) {
          process.stdout.write(stringToWrite);
          promptWritten = true;
          return;
        }
        process.stdout.write("*".repeat(stringToWrite.length));
      };

    rl.question(query, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

export const secureConfig = new SecureConfig();
