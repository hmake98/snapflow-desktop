import fs from "fs";
import path from "path";

/** Settings a development run may take from the project's `.env`. */
export const DEV_ENV_KEYS = ["GITHUB_CLIENT_ID", "SNAPFLOW_AGENTS"] as const;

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
