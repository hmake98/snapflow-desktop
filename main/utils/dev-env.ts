import fs from "fs";
import path from "path";

/** Settings a development run may take from the project's `.env`. */
export const DEV_ENV_KEYS = [
  "GITHUB_CLIENT_ID",
  "SNAPFLOW_AGENTS",
  "APPWRITE_ENDPOINT",
  "APPWRITE_PROJECT_ID",
] as const;

/**
 * Development only: copy `DEV_ENV_KEYS` from the project-root `.env` into
 * `process.env`, unless already set. Packaged apps read nothing from disk.
 */
export function loadDevEnv(isPackaged: boolean, cwd = process.cwd()): void {
  if (isPackaged) return;
  const envPath = path.join(cwd, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf-8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || !(DEV_ENV_KEYS as readonly string[]).includes(m[1])) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, "$2");
    if (value && !process.env[m[1]]) process.env[m[1]] = value;
  }
}

/** `GITHUB_CLIENT_ID` at build time, embedded by `nextron.config.js`. */
const BUILT_IN_GITHUB_CLIENT_ID =
  process.env.SNAPFLOW_BUILT_IN_GITHUB_CLIENT_ID;

/**
 * The public GitHub OAuth App client ID for device-flow sign-in: the runtime
 * environment (including a development `.env`) first, then the one built in.
 */
export function githubClientId(
  env: Record<string, string | undefined> = process.env,
  builtIn: string | undefined = BUILT_IN_GITHUB_CLIENT_ID
): string | undefined {
  return env.GITHUB_CLIENT_ID || builtIn || undefined;
}

/** `APPWRITE_*` at build time, embedded by `nextron.config.js`. */
const BUILT_IN_APPWRITE = {
  endpoint: process.env.SNAPFLOW_BUILT_IN_APPWRITE_ENDPOINT,
  projectId: process.env.SNAPFLOW_BUILT_IN_APPWRITE_PROJECT_ID,
};

/** Where accounts live. Both values are public; there is no key. */
export interface AppwriteConfig {
  /** The API endpoint without a trailing slash, e.g. https://…/v1 */
  endpoint: string;
  projectId: string;
}

/**
 * The Appwrite project for sign-in, or null when it is not set up. Without
 * one the app runs on the local profile alone and shows no sign-in screen.
 */
export function appwriteConfig(
  env: Record<string, string | undefined> = process.env,
  builtIn: { endpoint?: string; projectId?: string } = BUILT_IN_APPWRITE
): AppwriteConfig | null {
  const endpoint = (env.APPWRITE_ENDPOINT || builtIn.endpoint || "").trim();
  const projectId = (env.APPWRITE_PROJECT_ID || builtIn.projectId || "").trim();
  // Passwords are sent to this address, so plain http is refused.
  if (!URL.canParse(endpoint) || new URL(endpoint).protocol !== "https:") {
    return null;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(projectId)) return null;
  return { endpoint: endpoint.replace(/\/+$/, ""), projectId };
}
