import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  CliClaudeRuntime,
  MINIMUM_CLAUDE_VERSION,
  claudeArgs,
  claudeEnv,
  compareVersions,
  knownClaudeLocations,
  parseAuthStatus,
  type ClaudeRuntimeDeps,
} from "../../../../main/services/agents/claude-runtime";
import type { ClaudeStreamEvent } from "../../../../main/services/agents/claude-stream";

vi.mock("electron-store", () => ({
  default: class {
    get() {
      return null;
    }
    set() {}
  },
}));

const FAKE = path.join(__dirname, "fake-claude", "fake-claude.cjs");
const SECRETS = {
  GITHUB_TOKEN: "ghp_not_for_agents",
  ANTHROPIC_API_KEY: "sk-ant-not-for-agents",
  SSH_AUTH_SOCK: "/tmp/agent.sock",
  AWS_SECRET_ACCESS_KEY: "aws-not-for-agents",
};

let dir: string;
let sharedBin: string;
let sharedScenario: string;

// Executing a script that was just written can stall the whole process on macOS
// while the system scans it. One wrapper is written once; tests change only its data.
beforeAll(() => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "snapflow-fake-bin-"));
  sharedBin = path.join(shared, "claude");
  sharedScenario = path.join(shared, "scenario.json");
  fs.writeFileSync(
    sharedBin,
    `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$(dirname "$0")/scenario.json" "$@"\n`,
    { mode: 0o755 }
  );
  spawnSync(sharedBin, ["--version"]);
});

afterAll(() => {
  fs.rmSync(path.dirname(sharedBin), { recursive: true, force: true });
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "snapflow-fake-claude-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

interface Scenario {
  version?: string;
  auth?: object | string;
  stream?: string;
  exitCode?: number;
  stderr?: string;
  hang?: boolean;
  signInFromSettings?: boolean;
}

/** Writes an executable `claude` that runs the fake with this scenario. */
function fakeClaude(scenario: Scenario): { bin: string; record: string } {
  const record = path.join(dir, "record.json");
  fs.writeFileSync(sharedScenario, JSON.stringify({ ...scenario, record }));
  return { bin: sharedBin, record };
}

function runtime(
  chosen: string | null,
  deps: Partial<ClaudeRuntimeDeps> = {}
): CliClaudeRuntime {
  return new CliClaudeRuntime({
    chosenPath: () => chosen,
    home: dir,
    env: { PATH: process.env.PATH, HOME: dir, LANG: "en_US.UTF-8", ...SECRETS },
    ...deps,
  });
}

const readRecord = (record: string) =>
  JSON.parse(fs.readFileSync(record, "utf8")) as {
    args: string[];
    stdin: string;
    env: Record<string, string>;
    cwd: string;
    pid: number;
  };

const posixOnly = describe.skipIf(process.platform === "win32");

describe("versions", () => {
  it("compares release numbers, not text", () => {
    expect(compareVersions("2.1.353", "2.1.40")).toBe(1);
    expect(compareVersions("2.0.999", "2.1.0")).toBe(-1);
    expect(
      compareVersions(MINIMUM_CLAUDE_VERSION, MINIMUM_CLAUDE_VERSION)
    ).toBe(0);
  });
});

describe("parseAuthStatus", () => {
  it("keeps only whether Claude Code is signed in and how", () => {
    const status = parseAuthStatus(
      JSON.stringify({
        loggedIn: true,
        authMethod: "claude.ai",
        email: "someone@example.com",
        orgId: "org",
      })
    );

    expect(status).toEqual({ loggedIn: true, authMethod: "claude.ai" });
  });

  it("returns nothing for output it cannot read", () => {
    expect(parseAuthStatus("Usage: claude auth")).toBeNull();
    expect(parseAuthStatus('{"other": 1}')).toBeNull();
  });
});

describe("claudeEnv", () => {
  it("passes only what Claude Code needs, never tokens or keys", () => {
    const env = claudeEnv({
      PATH: "/bin",
      HOME: "/home/me",
      LC_ALL: "C",
      HTTPS_PROXY: "http://proxy",
      CLAUDE_CONFIG_DIR: "/home/me/.claude",
      GH_TOKEN: "x",
      ZOHO_CLIENT_SECRET: "x",
      ELECTRON_RUN_AS_NODE: "1",
      ...SECRETS,
    });

    expect(Object.keys(env).sort()).toEqual([
      "CLAUDE_CONFIG_DIR",
      "HOME",
      "HTTPS_PROXY",
      "LC_ALL",
      "PATH",
    ]);
  });
});

describe("claudeArgs", () => {
  const base = {
    cwd: "/w",
    prompt: "secret prompt",
    model: "haiku",
    tools: [],
  };

  it("never uses --bare, which would ignore the subscription sign-in", () => {
    expect(claudeArgs(base)).not.toContain("--bare");
  });

  it("loads no settings files and no MCP servers but SnapFlow's", () => {
    const args = claudeArgs(base);

    expect(args).toEqual(
      expect.arrayContaining([
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--strict-mcp-config",
      ])
    );
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).not.toContain("secret prompt");
  });

  it("passes each stage option", () => {
    const args = claudeArgs({
      ...base,
      effort: "low",
      tools: ["Read", "Grep"],
      allowedTools: ["Read"],
      disallowedTools: ["Bash(git push *)"],
      jsonSchema: { type: "object" },
      mcpConfig: '{"mcpServers":{}}',
      instructionsDir: "/w",
      sessionId: "11111111-1111-1111-1111-111111111111",
      maxTurns: 4,
    });

    expect(args.join(" ")).toContain(
      "--tools Read,Grep --effort low --allowedTools Read --disallowedTools Bash(git push *) " +
        '--json-schema {"type":"object"} --mcp-config {"mcpServers":{}} --add-dir /w ' +
        "--session-id 11111111-1111-1111-1111-111111111111 --max-turns 4"
    );
  });

  it("resumes instead of starting a new session", () => {
    const args = claudeArgs({ ...base, sessionId: "a", resumeSessionId: "b" });

    expect(args).toContain("--resume");
    expect(args).not.toContain("--session-id");
  });
});

describe("knownClaudeLocations", () => {
  it("checks the native installer's folder first", () => {
    expect(knownClaudeLocations("darwin", "/Users/me", {})[0]).toBe(
      "/Users/me/.local/bin/claude"
    );
    expect(
      knownClaudeLocations("win32", "C:\\Users\\me", {
        USERPROFILE: "C:\\Users\\me",
      })[0]
    ).toBe("C:\\Users\\me\\.local\\bin\\claude.exe");
  });
});

posixOnly("status", () => {
  it("is ready when Claude Code is new enough and signed in, without reading the account", async () => {
    const { bin } = fakeClaude({});
    const status = await runtime(bin).status();

    expect(status).toMatchObject({
      state: "ready",
      action: null,
      path: bin,
      foundBy: "setting",
      version: "2.1.353",
      authMethod: "claude.ai",
      message: "Claude Code 2.1.353 is ready.",
    });
    expect(JSON.stringify(status)).not.toContain("someone@example.com");
  });

  it("asks to install Claude Code when it cannot be found", async () => {
    const run = vi.fn(async () => ({ code: 1, stdout: "", stderr: "" }));
    const status = await runtime(null, {
      isExecutable: () => false,
      run,
    }).status();

    expect(status).toMatchObject({
      state: "missing",
      action: "install",
      path: null,
      helpUrl: "https://code.claude.com/docs/en/setup",
    });
    expect(status.message).toMatch(/not installed/);
  });

  it("names a chosen program that cannot run", async () => {
    const status = await runtime(path.join(dir, "nope")).status();

    expect(status).toMatchObject({ state: "missing", action: "choose-path" });
    expect(status.message).toContain(path.join(dir, "nope"));
  });

  it("asks for an update when Claude Code is too old", async () => {
    const { bin } = fakeClaude({ version: "2.0.1" });
    const status = await runtime(bin).status();

    expect(status).toMatchObject({
      state: "too-old",
      action: "update",
      version: "2.0.1",
    });
    expect(status.message).toBe(
      `Claude Code 2.0.1 is too old. SnapFlow needs ${MINIMUM_CLAUDE_VERSION} or newer: run "claude update" in a terminal, then check again.`
    );
  });

  it("asks to sign in when Claude Code is signed out", async () => {
    const { bin } = fakeClaude({
      auth: { loggedIn: false, authMethod: "none" },
    });
    const status = await runtime(bin).status();

    expect(status).toMatchObject({
      state: "signed-out",
      action: "sign-in",
      authMethod: null,
    });
    expect(status.message).toMatch(/signed out/);
  });

  it("is signed out when the only sign-in is in settings a run does not load", async () => {
    const { bin } = fakeClaude({ signInFromSettings: true });

    expect(await runtime(bin).status()).toMatchObject({ state: "signed-out" });
  });

  it("reports a chosen program the system cannot load instead of failing", async () => {
    const bin = path.join(dir, "claude");
    fs.writeFileSync(bin, Buffer.from([0, 1, 2, 3]), { mode: 0o755 });

    expect(await runtime(bin).status()).toMatchObject({
      state: "unavailable",
      chosenPath: bin,
    });
  });

  it("checks the newly chosen program even while an older check is running", async () => {
    const { bin } = fakeClaude({});
    let chosen = path.join(dir, "nope");
    const rt = runtime(null, { chosenPath: () => chosen });

    const older = rt.status();
    await Promise.resolve();
    await Promise.resolve();
    chosen = bin;
    const newer = rt.status({ refresh: true });

    expect(await newer).toMatchObject({ state: "ready", path: bin });
    await older;
    expect(await rt.status()).toMatchObject({ path: bin });
  });

  it("lets a script install find the interpreter beside it", async () => {
    fs.symlinkSync(process.execPath, path.join(dir, "fake-node"));
    const bin = path.join(dir, "claude");
    fs.writeFileSync(
      bin,
      `#!/usr/bin/env fake-node\nconsole.log(process.argv.includes("--version") ? "2.1.353" : '{"loggedIn":true}');\n`,
      { mode: 0o755 }
    );

    const status = await runtime(bin, {
      env: { PATH: "/usr/bin:/bin" },
    }).status();

    expect(status).toMatchObject({ state: "ready" });
  });

  it("says when the sign-in state cannot be read", async () => {
    const { bin } = fakeClaude({ auth: "Unknown command: auth" });

    expect(await runtime(bin).status()).toMatchObject({
      state: "unavailable",
      action: "check-again",
    });
  });

  it("finds Claude Code through the user's login shell when the app has no shell PATH", async () => {
    const run = vi.fn(async (_file: string, args: string[]) => {
      if (args[0] === "-ilc") {
        return { code: 0, stdout: "Welcome!\n/opt/tools/claude\n", stderr: "" };
      }
      if (args[0] === "--version") {
        return { code: 0, stdout: "2.2.0 (Claude Code)", stderr: "" };
      }
      return { code: 0, stdout: '{"loggedIn":true}', stderr: "" };
    });
    const status = await runtime(null, {
      env: { SHELL: "/bin/zsh", PATH: "/usr/bin" },
      isExecutable: (file) => file === "/opt/tools/claude",
      run,
    }).status();

    expect(run).toHaveBeenCalledWith(
      "/bin/zsh",
      ["-ilc", "command -v claude"],
      expect.anything()
    );
    expect(status).toMatchObject({
      state: "ready",
      path: "/opt/tools/claude",
      foundBy: "login-shell",
    });
  });

  it("keeps the last check until asked to check again", async () => {
    const { bin } = fakeClaude({});
    const rt = runtime(bin);
    const first = await rt.status();

    expect(await rt.status()).toBe(first);
    expect(await rt.status({ refresh: true })).not.toBe(first);
  });
});

posixOnly("start", () => {
  it("runs a stage in print mode with the prompt on stdin and no credentials in its environment", async () => {
    const { bin, record } = fakeClaude({ stream: "success" });
    const events: ClaudeStreamEvent[] = [];
    const cwd = fs.mkdtempSync(path.join(dir, "worktree-"));

    const outcome = await runtime(bin).start({
      cwd,
      prompt: "Explain this Snap",
      model: "haiku",
      tools: ["Read"],
      jsonSchema: { type: "object" },
      instructionsDir: cwd,
      onEvent: (event) => events.push(event),
    }).done;

    expect(outcome).toMatchObject({
      status: "done",
      structuredOutput: { cause: "total not recalculated" },
    });
    expect(events[0]).toMatchObject({ type: "started" });

    const seen = readRecord(record);
    expect(seen.stdin).toBe("Explain this Snap");
    expect(seen.args).not.toContain("Explain this Snap");
    expect(seen.args).not.toContain("--bare");
    expect(fs.realpathSync(seen.cwd)).toBe(fs.realpathSync(cwd));
    for (const key of Object.keys(SECRETS)) {
      expect(seen.env[key]).toBeUndefined();
    }
    expect(seen.env.HOME).toBe(dir);
    expect(seen.env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD).toBe("1");
  });

  it("does not ask Claude Code to read CLAUDE.md files unless told to", async () => {
    const { bin, record } = fakeClaude({ stream: "success" });

    await runtime(bin).start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
    }).done;

    expect(
      readRecord(record).env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD
    ).toBeUndefined();
  });

  it("reports a signed-out run with a clear message", async () => {
    const { bin } = fakeClaude({ stream: "signed-out", exitCode: 1 });

    const outcome = await runtime(bin).start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
    }).done;

    expect(outcome).toMatchObject({
      status: "failed",
      reason: "signed-out",
      message:
        "Claude Code is signed out. Sign in to Claude Code, then try again.",
    });
  });

  it("reports a usage limit with its reset time", async () => {
    const { bin } = fakeClaude({ stream: "usage-limit", exitCode: 1 });

    const outcome = await runtime(bin).start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
    }).done;

    expect(outcome).toMatchObject({
      reason: "usage-limit",
      action: "wait",
      resetsAt: 1797804600,
    });
  });

  it("stops a running process and its tools when cancelled", async () => {
    const { bin, record } = fakeClaude({ stream: "started", hang: true });
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => (started = resolve));

    const run = runtime(bin).start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
      onEvent: (event) => event.type === "started" && started(),
    });
    await startedPromise;
    run.cancel();
    const outcome = await run.done;

    expect(outcome).toMatchObject({
      status: "failed",
      reason: "cancelled",
      action: "retry",
      sessionId: "5383a8ab-a95b-47ad-9b3b-2f76938d3cb9",
    });
    expect(outcome.status === "failed" && outcome.message).toMatch(
      /^Stopped before it finished\./
    );
    expect(() => process.kill(readRecord(record).pid, 0)).toThrow();
  });

  it("stops every running process at once", async () => {
    const { bin } = fakeClaude({ stream: "started", hang: true });
    const rt = runtime(bin);
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => (started = resolve));
    const run = rt.start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
      onEvent: (event) => event.type === "started" && started(),
    });
    await startedPromise;

    rt.cancelAll();

    expect(await run.done).toMatchObject({ reason: "cancelled" });
  });

  it("force-stops at once on quit, even a process already asked to stop", async () => {
    const { bin } = fakeClaude({ stream: "started", hang: true });
    const signals: boolean[] = [];
    const rt = runtime(bin, {
      kill: (child, _platform, force) => {
        signals.push(force);
        if (!force) return;
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {
          // Already gone.
        }
      },
    });
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => (started = resolve));
    const run = rt.start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
      onEvent: (event) => event.type === "started" && started(),
    });
    await startedPromise;

    run.cancel();
    rt.cancelAll();

    expect(signals).toEqual([false, true]);
    expect(await run.done).toMatchObject({ reason: "cancelled" });
  });

  it("does not start a process when cancelled first", async () => {
    const { bin, record } = fakeClaude({ stream: "success" });
    const run = runtime(bin).start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
    });
    run.cancel();

    expect(await run.done).toMatchObject({ reason: "cancelled" });
    expect(fs.existsSync(record)).toBe(false);
  });

  it("reports a crash with the exit code and stderr kept for details", async () => {
    const { bin } = fakeClaude({
      stream: "started",
      exitCode: 3,
      stderr: "fatal: out of memory",
    });

    const outcome = await runtime(bin).start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
    }).done;

    expect(outcome).toMatchObject({
      reason: "crashed",
      detail: "exit code 3\nfatal: out of memory",
    });
  });

  it("does not start when Claude Code is not ready", async () => {
    const { bin, record } = fakeClaude({ version: "1.0.0", stream: "success" });

    const outcome = await runtime(bin).start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
    }).done;

    expect(outcome).toMatchObject({
      reason: "not-ready",
      action: "check-again",
    });
    expect(fs.existsSync(record)).toBe(false);
  });

  it("does not start when Claude Code is signed out", async () => {
    const { bin, record } = fakeClaude({
      auth: { loggedIn: false },
      stream: "success",
    });

    const outcome = await runtime(bin).start({
      cwd: dir,
      prompt: "p",
      model: "haiku",
      tools: [],
    }).done;

    expect(outcome).toMatchObject({ reason: "signed-out", action: "sign-in" });
    expect(fs.existsSync(record)).toBe(false);
  });
});
