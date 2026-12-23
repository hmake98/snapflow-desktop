/**
 * Keeps credentials out of the log files. Request errors carry the whole
 * request, including its Authorization header and form body, so errors are
 * reduced to their message, stack and response before they are written.
 */

import fs from "fs";
import path from "path";
import log from "electron-log";
import { REDACTED, redactText } from "../services/capture-context/redaction";

const SECRET_KEY = /token|secret|passw|authorization|cookie|api[_-]?key/i;
const MAX_DEPTH = 5;

// Raw request headers are logged with "\\r\\n" written out, which hides where a
// header name starts from the shared rules.
const AUTH_SCHEME = /((?:bearer|zoho-oauthtoken)\s+)[^\s"'\\[]{8,}/gi;
const COOKIE_HEADER = /(cookie["']?\s*:\s*)[^\r\n"'\\[]+/gi;

const clean = (text: string): string =>
  redactText(
    text
      .replace(AUTH_SCHEME, `$1${REDACTED}`)
      .replace(COOKIE_HEADER, `$1${REDACTED}`)
  ).text;

function describeError(error: Error, depth: number): string {
  const { code, response, cause } = error as Error & {
    code?: unknown;
    response?: { status?: unknown; data?: unknown };
    cause?: unknown;
  };
  const lines = [error.stack || `${error.name}: ${error.message}`];
  if (code !== undefined) lines.push(`Code: ${String(code)}`);
  if (response) {
    const data = JSON.stringify(withoutCredentials(response.data, depth + 1));
    lines.push(`Response: ${String(response.status)} ${data}`);
  }
  if (cause !== undefined) {
    const inner = withoutCredentials(cause, depth + 1);
    lines.push(
      `Caused by: ${typeof inner === "string" ? inner : JSON.stringify(inner)}`
    );
  }
  return clean(lines.join("\n"));
}

/** A copy of a logged value that holds no credentials. */
export function withoutCredentials(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return clean(value);
  if (typeof value !== "object" || value === null) return value;
  if (value instanceof Date) return value;
  if (depth > MAX_DEPTH) return "[...]";
  if (value instanceof Error) return describeError(value, depth);
  if (Array.isArray(value)) {
    return value.map((item) => withoutCredentials(item, depth + 1));
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return `[${prototype.constructor?.name ?? "Object"}]`;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEY.test(key) && item
        ? REDACTED
        : withoutCredentials(item, depth + 1),
    ])
  );
}

export function keepCredentialsOutOfLogs(): void {
  log.hooks.push((message) => ({
    ...message,
    data: message.data.map((item) => withoutCredentials(item)),
  }));
}

/** Removes credentials that earlier versions wrote to the log files. */
export function cleanLogFiles(
  directory = path.dirname(log.transports.file.getFile().path)
): void {
  try {
    for (const name of fs.readdirSync(directory)) {
      if (!name.endsWith(".log")) continue;
      const file = path.join(directory, name);
      const before = fs.readFileSync(file, "utf8");
      const after = clean(before);
      if (after !== before) fs.writeFileSync(file, after);
    }
  } catch (error) {
    log.warn("[App] Could not clean earlier log files:", error);
  }
}
