import { execFile, spawn, type ChildProcess } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { agentSettings } from "./agent-settings";
import {
  ClaudeStreamParser,
  failure,
  type ClaudeRunOutcome,
  type ClaudeStreamEvent,
} from "./claude-stream";

/** The oldest Claude Code this runtime was tested against. */
export const MINIMUM_CLAUDE_VERSION = "2.1.353";
export const CLAUDE_INSTALL_URL = "https://code.claude.com/docs/en/setup";

/** Environment variables for a child process. */
export type Env = Record<string, string | undefined>;

export type ClaudeState =
  "ready" | "missing" | "too-old" | "signed-out" | "unavailable";

/** The one step that fixes a status that is not ready. */
export type ClaudeStatusAction =
  "install" | "choose-path" | "update" | "sign-in" | "check-again";

export interface ClaudeStatus {
  state: ClaudeState;
  /** Plain words, safe to show as is. */
  message: string;
  action: ClaudeStatusAction | null;
  path: string | null;
  /** How the binary was found. */
  foundBy: "setting" | "known-location" | "login-shell" | null;
  version: string | null;
  minimumVersion: string;
  /** e.g. `claude.ai` or `api-key`; never the account or its credentials. */
  authMethod: string | null;
  /** The binary chosen in Settings, if any. */
  chosenPath: string | null;
  /** Where to read how to install Claude Code, when it is missing. */
  helpUrl: string | null;
  checkedAt: number;
  detail?: string;
}

export type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ClaudeRunOptions {
  /** The folder the process runs in, e.g. a run's worktree. */
  cwd: string;
  /** Sent on stdin, never as an argument. */
  prompt: string;
  model: string;
  effort?: ClaudeEffort;
  /** Built-in tools available; empty means none. */
  tools: string[];
  allowedTools?: string[];
  disallowedTools?: string[];
  /** A JSON Schema the final answer must match. */
  jsonSchema?: object;
  /** MCP server config (JSON string or file); no other MCP server is loaded. */
  mcpConfig?: string;
  sessionId?: string;
  resumeSessionId?: string;
  maxTurns?: number;
  /**
   * `--restricted`: file tools stay inside `cwd`, symlinks included, and no
   * command-running tool is available unless `tools` names it (spec 04).
   */
  restricted?: boolean;
  /** False keeps no transcript on disk, so the run cannot be resumed. */
  persistSession?: boolean;
  /**
   * A folder whose `CLAUDE.md` the model should read, without loading that
   * folder's settings or hooks (verified in AG-1, see spec 04).
   */
  instructionsDir?: string;
  onEvent?: (event: ClaudeStreamEvent) => void;
}

export interface ClaudeRun {
  readonly done: Promise<ClaudeRunOutcome>;
  cancel(force?: boolean): void;
}

/** Another sign-in method or an SDK can replace the CLI behind this. */
export interface ClaudeRuntime {
  status(options?: { refresh?: boolean }): Promise<ClaudeStatus>;
  start(options: ClaudeRunOptions): ClaudeRun;
  cancelAll(): void;
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface ClaudeRuntimeDeps {
  platform: NodeJS.Platform;
  home: string;
  env: Env;
  chosenPath(): string | null;
  isExecutable(file: string): boolean;
  run(
    file: string,
    args: string[],
    options: { env: Env; timeoutMs: number }
  ): Promise<CommandResult>;
  spawn: typeof spawn;
  kill(child: ChildProcess, platform: NodeJS.Platform, force: boolean): void;
}

const CHECK_TIMEOUT_MS = 15_000;
const SHELL_TIMEOUT_MS = 8_000;
const KILL_GRACE_MS = 5_000;
const STDERR_KEEP = 4_000;

/**
 * Environment variables a `claude` process may see. Everything else stays
 * out, including GitHub, Zoho, cloud and SSH credentials and
 * `ANTHROPIC_API_KEY`: Claude Code signs in on its own.
 */
const PASSED_ENV = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LANGUAGE",
  "TERM",
  "TMPDIR",
  "TMP",
  "TEMP",
  "TZ",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "XDG_RUNTIME_DIR",
  "CLAUDE_CONFIG_DIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "HOMEDRIVE",
  "HOMEPATH",
]);

export function claudeEnv(env: Env): Env {
  const out: Env = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (PASSED_ENV.has(upper) || upper.startsWith("LC_")) out[key] = value;
  }
  return out;
}

export function knownClaudeLocations(
  platform: NodeJS.Platform,
  home: string,
  env: Env
): string[] {
  if (platform === "win32") {
    const profile = env.USERPROFILE || home;
    return [
      path.win32.join(profile, ".local", "bin", "claude.exe"),
      path.win32.join(profile, ".claude", "local", "claude.exe"),
    ];
  }
  return [
    path.posix.join(home, ".local", "bin", "claude"),
    path.posix.join(home, ".claude", "local", "claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    path.posix.join(home, ".npm-global", "bin", "claude"),
    path.posix.join(home, ".bun", "bin", "claude"),
    "/usr/bin/claude",
  ];
}

export function parseVersion(output: string): string | null {
  const match = output.match(/(\d+)\.(\d+)\.(\d+)/);
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** The `claude` arguments for one stage. Never `--bare`: it ignores the subscription sign-in. */
export function claudeArgs(options: ClaudeRunOptions): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    options.model,
    "--permission-mode",
    "dontAsk",
    // No user, project or local settings: a repository's hooks and settings never load.
    "--setting-sources",
    "",
    // Only the MCP servers SnapFlow passes, never the user's mail or calendar servers.
    "--strict-mcp-config",
    "--tools",
    options.tools.join(","),
  ];
  if (options.effort) args.push("--effort", options.effort);
  if (options.allowedTools?.length) {
    args.push("--allowedTools", options.allowedTools.join(","));
  }
  if (options.disallowedTools?.length) {
    args.push("--disallowedTools", options.disallowedTools.join(","));
  }
  if (options.jsonSchema) {
    args.push("--json-schema", JSON.stringify(options.jsonSchema));
  }
  if (options.mcpConfig) args.push("--mcp-config", options.mcpConfig);
  if (options.instructionsDir) args.push("--add-dir", options.instructionsDir);
  if (options.resumeSessionId) {
    args.push("--resume", options.resumeSessionId);
  } else if (options.sessionId) {
    args.push("--session-id", options.sessionId);
  }
  if (options.maxTurns) args.push("--max-turns", String(options.maxTurns));
  if (options.restricted) args.push("--restricted");
  if (options.persistSession === false) args.push("--no-session-persistence");
  return args;
}

function defaultDeps(): ClaudeRuntimeDeps {
  return {
    platform: process.platform,
    home: os.homedir(),
    env: process.env,
    chosenPath: () => agentSettings.getClaudePath(),
    isExecutable(file) {
      try {
        if (!fs.statSync(file).isFile()) return false;
        if (process.platform !== "win32")
          fs.accessSync(file, fs.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    },
    run(file, args, { env, timeoutMs }) {
      return new Promise((resolve) => {
        try {
          const child = execFile(
            file,
            args,
            {
              env: env as NodeJS.ProcessEnv,
              timeout: timeoutMs,
              // Interactive shells ignore SIGTERM.
              killSignal: "SIGKILL",
              maxBuffer: 1024 * 1024,
              windowsHide: true,
              cwd: os.tmpdir(),
            },
            (error, stdout, stderr) => {
              // A non-zero exit puts the exit code on `error.code`; a timeout leaves no code.
              const exitCode = (error as { code?: unknown } | null)?.code;
              const code = !error
                ? 0
                : typeof exitCode === "number"
                  ? exitCode
                  : null;
              resolve({ code, stdout: String(stdout), stderr: String(stderr) });
            }
          );
          child.stdin?.end();
        } catch (error) {
          resolve({ code: null, stdout: "", stderr: String(error) });
        }
      });
    },
    spawn,
    kill(child, platform, force) {
      if (!child.pid) return;
      try {
        if (platform === "win32") {
          execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
            windowsHide: true,
          });
        } else {
          // The process leads its own group, so this also stops the tools it started.
          process.kill(-child.pid, force ? "SIGKILL" : "SIGTERM");
        }
      } catch {
        // Already gone.
      }
    },
  };
}

type Located =
  | {
      found: true;
      path: string;
      foundBy: "setting" | "known-location" | "login-shell";
    }
  | { found: false; chosenMissing: string | null };

/** Runs the user's installed, unmodified `claude` in print mode. */
export class CliClaudeRuntime implements ClaudeRuntime {
  private readonly deps: ClaudeRuntimeDeps;
  private lastStatus: ClaudeStatus | null = null;
  private checking: Promise<ClaudeStatus> | null = null;
  private readonly active = new Set<ClaudeRun>();

  constructor(deps: Partial<ClaudeRuntimeDeps> = {}) {
    this.deps = { ...defaultDeps(), ...deps };
  }

  async status({ refresh = false } = {}): Promise<ClaudeStatus> {
    if (!refresh) {
      if (this.lastStatus?.chosenPath === this.deps.chosenPath()) {
        return this.lastStatus;
      }
      if (this.checking) return this.checking;
    }
    // A check already running may have read an older choice, so follow it with a new one.
    const next: Promise<ClaudeStatus> = (this.checking ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.check())
      .finally(() => {
        if (this.checking === next) this.checking = null;
      });
    this.checking = next;
    return next;
  }

  start(options: ClaudeRunOptions): ClaudeRun {
    let cancelled = false;
    let child: ChildProcess | null = null;
    let forceKill: NodeJS.Timeout | null = null;

    const run: ClaudeRun = {
      done: Promise.resolve().then(async () => {
        const status = await this.status();
        const ready =
          status.state === "ready"
            ? status
            : await this.status({ refresh: true });
        if (cancelled) return failure("cancelled");
        if (ready.state !== "ready" || !ready.path) {
          return ready.state === "signed-out"
            ? failure("signed-out")
            : failure("not-ready", { detail: ready.message });
        }
        try {
          child = this.spawnClaude(ready.path, options);
        } catch (error) {
          return failure("crashed", { detail: String(error) });
        }
        return this.collect(child, options, () => cancelled);
      }),
      cancel: (force = false) => {
        if (cancelled && !force) return;
        cancelled = true;
        if (!child) return;
        this.deps.kill(child, this.deps.platform, force);
        if (force) return;
        const target = child;
        forceKill = setTimeout(
          () => this.deps.kill(target, this.deps.platform, true),
          KILL_GRACE_MS
        );
        forceKill.unref?.();
      },
    };

    this.active.add(run);
    run.done.finally(() => {
      this.active.delete(run);
      if (forceKill) {
        clearTimeout(forceKill);
        // The process can exit while a tool it started ignores the first signal.
        if (child) this.deps.kill(child, this.deps.platform, true);
      }
    });
    return run;
  }

  // Used on quit, where no later force-stop timer would get to run.
  cancelAll(): void {
    this.active.forEach((run) => run.cancel(true));
  }

  private spawnClaude(binary: string, options: ClaudeRunOptions): ChildProcess {
    const env = this.binaryEnv(binary);
    if (options.instructionsDir) {
      env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD = "1";
    }
    return this.deps.spawn(binary, claudeArgs(options), {
      cwd: options.cwd,
      env: env as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      detached: this.deps.platform !== "win32",
    });
  }

  // A script or shim install needs its interpreter, which usually sits beside it.
  private binaryEnv(binary: string): Env {
    const env = claudeEnv(this.deps.env);
    const paths = this.deps.platform === "win32" ? path.win32 : path.posix;
    const key =
      Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
    env[key] = [paths.dirname(binary), env[key]]
      .filter(Boolean)
      .join(paths.delimiter);
    return env;
  }

  private collect(
    child: ChildProcess,
    options: ClaudeRunOptions,
    wasCancelled: () => boolean
  ): Promise<ClaudeRunOutcome> {
    return new Promise((resolve) => {
      const parser = new ClaudeStreamParser(options.onEvent);
      let stderr = "";
      let settled = false;
      const settle = (outcome: ClaudeRunOutcome) => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };

      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => parser.push(chunk));
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-STDERR_KEEP);
      });
      child.on("error", (error) => {
        settle(failure("crashed", { detail: error.message }));
      });
      child.on("close", (code) => {
        const outcome = parser.finish(code, stderr, !!options.jsonSchema);
        settle(
          wasCancelled()
            ? failure("cancelled", { sessionId: outcome.sessionId })
            : outcome
        );
      });

      // The process may exit before reading its prompt; that shows up in the outcome.
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(options.prompt);
    });
  }

  private async check(): Promise<ClaudeStatus> {
    const chosenPath = this.deps.chosenPath();
    const base = {
      minimumVersion: MINIMUM_CLAUDE_VERSION,
      chosenPath,
      helpUrl: null,
      checkedAt: Date.now(),
      authMethod: null,
      version: null,
    };
    const located = await this.locate(chosenPath);
    if (located.found === false) {
      this.lastStatus = {
        ...base,
        state: "missing",
        path: null,
        foundBy: null,
        ...(located.chosenMissing
          ? {
              message: `SnapFlow cannot run Claude Code at ${located.chosenMissing}. Choose another file, or let SnapFlow find it.`,
              action: "choose-path" as const,
            }
          : {
              message:
                "Claude Code is not installed, or SnapFlow cannot find it. Install it, then check again. On Windows, SnapFlow supports only the native install (claude.exe).",
              action: "install" as const,
              helpUrl: CLAUDE_INSTALL_URL,
            }),
      };
      return this.lastStatus;
    }

    const found = { ...base, path: located.path, foundBy: located.foundBy };
    const env = this.binaryEnv(located.path);
    const versionRun = await this.deps.run(located.path, ["--version"], {
      env,
      timeoutMs: CHECK_TIMEOUT_MS,
    });
    const version = parseVersion(versionRun.stdout);
    if (!version) {
      this.lastStatus = {
        ...found,
        state: "unavailable",
        message:
          "Claude Code did not answer when SnapFlow asked for its version. Check again, or reinstall it.",
        action: "check-again",
        detail: versionRun.stderr.trim() || undefined,
      };
      return this.lastStatus;
    }
    if (compareVersions(version, MINIMUM_CLAUDE_VERSION) < 0) {
      this.lastStatus = {
        ...found,
        version,
        state: "too-old",
        message: `Claude Code ${version} is too old. SnapFlow needs ${MINIMUM_CLAUDE_VERSION} or newer: run "claude update" in a terminal, then check again.`,
        action: "update",
      };
      return this.lastStatus;
    }

    const authRun = await this.deps.run(
      located.path,
      // The same settings scope as a run; only accepted before the subcommand.
      ["--setting-sources", "", "auth", "status", "--json"],
      { env, timeoutMs: CHECK_TIMEOUT_MS }
    );
    const auth = parseAuthStatus(authRun.stdout);
    if (!auth) {
      this.lastStatus = {
        ...found,
        version,
        state: "unavailable",
        message:
          "SnapFlow could not tell whether Claude Code is signed in. Check again.",
        action: "check-again",
        detail: authRun.stderr.trim() || undefined,
      };
    } else if (!auth.loggedIn) {
      this.lastStatus = {
        ...found,
        version,
        state: "signed-out",
        message:
          'Claude Code is installed but signed out. Run "claude" in a terminal and sign in, then check again.',
        action: "sign-in",
      };
    } else {
      this.lastStatus = {
        ...found,
        version,
        authMethod: auth.authMethod,
        state: "ready",
        message: `Claude Code ${version} is ready.`,
        action: null,
      };
    }
    return this.lastStatus;
  }

  private async locate(chosenPath: string | null): Promise<Located> {
    if (chosenPath) {
      return this.deps.isExecutable(chosenPath)
        ? { found: true, path: chosenPath, foundBy: "setting" }
        : { found: false, chosenMissing: chosenPath };
    }
    const { platform, home, env } = this.deps;
    for (const candidate of knownClaudeLocations(platform, home, env)) {
      if (this.deps.isExecutable(candidate)) {
        return { found: true, path: candidate, foundBy: "known-location" };
      }
    }
    const fromShell = await this.fromLoginShell();
    if (fromShell) {
      return { found: true, path: fromShell, foundBy: "login-shell" };
    }
    return { found: false, chosenMissing: null };
  }

  // A packaged app may not inherit the shell PATH, so ask the user's own shell.
  private async fromLoginShell(): Promise<string | null> {
    const { platform, env } = this.deps;
    const lookup =
      platform === "win32"
        ? await this.deps.run("where.exe", ["claude"], {
            env: claudeEnv(env),
            timeoutMs: SHELL_TIMEOUT_MS,
          })
        : await this.deps.run(
            env.SHELL || "/bin/sh",
            ["-ilc", "command -v claude"],
            { env: claudeEnv(env), timeoutMs: SHELL_TIMEOUT_MS }
          );
    const candidates = lookup.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) =>
        platform === "win32"
          ? /^[a-z]:\\.*\.exe$/i.test(line)
          : line.startsWith("/")
      );
    return candidates.find((c) => this.deps.isExecutable(c)) ?? null;
  }
}

/** Reads only whether Claude Code is signed in, and how; nothing about the account. */
export function parseAuthStatus(
  stdout: string
): { loggedIn: boolean; authMethod: string | null } | null {
  const start = stdout.indexOf("{");
  if (start === -1) return null;
  try {
    const parsed = JSON.parse(stdout.slice(start)) as Record<string, unknown>;
    if (typeof parsed.loggedIn !== "boolean") return null;
    return {
      loggedIn: parsed.loggedIn,
      authMethod:
        typeof parsed.authMethod === "string" && parsed.authMethod !== "none"
          ? parsed.authMethod
          : null,
    };
  } catch {
    return null;
  }
}

export const claudeRuntime = new CliClaudeRuntime();
