import { spawnSync } from "child_process";
import { randomBytes } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "../../scripts/secret-guard.sh");
const hasGitleaks = spawnSync("gitleaks", ["version"]).status === 0;
const husky = path.resolve(__dirname, "../../node_modules/husky/bin.js");
const hookInstaller = path.resolve(__dirname, "../../scripts/install-hooks.js");

// A generated value in the documented shape of a GitHub token.
const fakeToken = () => `ghp_${randomBytes(18).toString("hex")}`;

const localOnlyFiles = [
  ".env",
  "config/prod.env",
  "resources/app-bootstrap.json",
  ".claude/settings.local.json",
  "certs/server.pem",
  "signing.key",
  "AuthKey.p8",
  "cert.p12",
  "win.PFX",
  "putty.ppk",
  "release.jks",
  "sign.keystore",
  "app.mobileprovision",
  "mac.provisionprofile",
  "id_rsa",
  "id_ecdsa",
  "keys/id_ed25519",
  "config/credentials.json",
  "client_secret_123.json",
  "service-account-prod.json",
  "client_secret.example.json",
  "service-account.template.json",
  "certs/server.example.pem",
];

const shareableFiles = [".env.example", "id_rsa.pub", "src/keys.ts"];

describe.skipIf(!hasGitleaks)("secret-guard.sh", { timeout: 30_000 }, () => {
  let dir: string;
  let repo: string;
  let env: NodeJS.ProcessEnv;

  const run = (command: string, args: string[]) => {
    const result = spawnSync(command, args, {
      cwd: repo,
      env,
      encoding: "utf-8",
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };

  const git = (...args: string[]) => {
    const result = run("git", args);
    expect(result.status, result.output).toBe(0);
    return result.output;
  };

  const guard = (...args: string[]) => run("sh", [script, ...args]);

  const stage = (file: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), content);
    git("add", "--force", file);
  };

  const commit = (message: string) =>
    git("commit", "--quiet", "--no-verify", "--allow-empty", "-m", message);

  const installHooks = () => {
    const hooks = {
      "pre-commit": `exec sh '${script}' staged`,
      "pre-push": `exec sh '${script}' push "$1"`,
    };
    for (const [name, body] of Object.entries(hooks)) {
      fs.writeFileSync(
        path.join(repo, ".git/hooks", name),
        `#!/bin/sh\n${body}\n`,
        { mode: 0o755 }
      );
    }
  };

  const remoteRefs = () => git("ls-remote", "origin");

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "secret-guard-test-"));
    repo = path.join(dir, "repo");
    env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !/^(GIT|GITLEAKS)_/.test(name)
      )
    ) as NodeJS.ProcessEnv;
    Object.assign(env, {
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig"),
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    });
    fs.mkdirSync(repo);
    git("init", "--quiet", "--initial-branch=main");
    git("init", "--quiet", "--bare", path.join(dir, "remote.git"));
    git("remote", "add", "origin", path.join(dir, "remote.git"));
    commit("base");
    git("push", "--quiet", "origin", "main");
    installHooks();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("allows an ordinary commit, annotated tag and push", () => {
    stage("notes.txt", "nothing private\n");
    git("commit", "--quiet", "-m", "add notes");
    git("tag", "-a", "v1", "-m", "first version");

    git("push", "--quiet", "origin", "main", "v1");
    git("push", "--quiet", "origin", "main:copy");

    expect(remoteRefs()).toContain("refs/tags/v1");
    expect(guard("range", "v1").status).toBe(0);
  });

  // A gitleaks rule is keyed on this word.
  it("allows harmless messages that mention sourcegraph", () => {
    commit("docs: mention sourcegraph search");
    git("tag", "-a", "inner", "-m", "sourcegraph notes");
    git("tag", "-a", "outer", "-m", "sourcegraph wrapper", "inner");

    const pushed = run("git", ["push", "origin", "main", "outer"]);

    expect(pushed.status, pushed.output).toBe(0);
    expect(remoteRefs()).toContain("refs/tags/outer");
  });

  describe.each(["color.ui", "color.diff"])("with %s=always", (setting) => {
    it("blocks staged and committed secrets when configured", () => {
      git("config", setting, "always");
      stage("a.txt", `token = "${fakeToken()}"\n`);

      const staged = guard("staged");
      commit("add file");
      const range = guard("range", "HEAD", "origin/main");

      expect(staged.status, staged.output).toBe(1);
      expect(staged.output).toContain("possible secret");
      expect(range.status, range.output).toBe(1);
      expect(range.output).toContain("possible secret");
    });

    it("blocks a commit and a push when passed with git -c", () => {
      stage("a.txt", `token = "${fakeToken()}"\n`);
      const before = remoteRefs();

      const committed = run("git", [
        "-c",
        `${setting}=always`,
        "commit",
        "-m",
        "add file",
      ]);
      commit("add file");
      const pushed = run("git", [
        "-c",
        `${setting}=always`,
        "push",
        "origin",
        "main",
      ]);

      expect(committed.output).toContain("possible secret");
      expect(committed.status).not.toBe(0);
      expect(pushed.output).toContain("possible secret");
      expect(pushed.status).not.toBe(0);
      expect(remoteRefs()).toBe(before);
    });
  });

  it.each(["git config", "git -c"])(
    "scans staged content as written with a textconv driver set by %s",
    (source) => {
      // "true" is a textconv driver with empty output.
      const setting = "diff.hide.textconv=true";
      const options = source === "git -c" ? ["-c", setting] : [];
      if (source === "git config") git("config", ...setting.split("="));
      fs.writeFileSync(
        path.join(repo, ".git/info/attributes"),
        "*.json diff=hide\n"
      );
      stage("settings.json", `{ "token": "${fakeToken()}" }\n`);

      const committed = run("git", [...options, "commit", "-m", "add file"]);

      expect(committed.output).toContain("possible secret");
      expect(committed.status).not.toBe(0);
    }
  );

  it.each(["UTF-8", "UTF-16"])(
    "blocks a push with a secret in a commit message (%s log output)",
    (encoding) => {
      git("config", "i18n.logOutputEncoding", encoding);
      commit(`rotate token ${fakeToken()}`);
      commit("later commit");
      const before = remoteRefs();

      const pushed = run("git", ["push", "origin", "main"]);

      expect(pushed.status).not.toBe(0);
      expect(pushed.output).toContain("commit or tag message");
      expect(remoteRefs()).toBe(before);
    }
  );

  it("blocks a push of an annotated tag with a secret in its message", () => {
    git("tag", "-a", "v1", "-m", `release ${fakeToken()}`);
    const before = remoteRefs();

    const pushed = run("git", ["push", "origin", "v1"]);

    expect(pushed.status).not.toBe(0);
    expect(pushed.output).toContain("commit or tag message");
    expect(remoteRefs()).toBe(before);
    expect(guard("range", "v1", "origin/main").status).toBe(1);
  });

  it("checks the message of a nested annotated tag", () => {
    git("tag", "-a", "inner", "-m", `release ${fakeToken()}`);
    git("tag", "-a", "outer", "-m", "wrapper", "inner");

    const pushed = run("git", ["push", "origin", "outer"]);

    expect(pushed.status).not.toBe(0);
    expect(pushed.output).toContain("commit or tag message");
  });

  it("refuses to commit key, credential and env files", () => {
    for (const file of localOnlyFiles) stage(file, "placeholder\n");

    const result = run("git", ["commit", "-m", "add files"]);

    expect(result.status).not.toBe(0);
    for (const file of localOnlyFiles) {
      expect(result.output).toContain(`  ${file}\n`);
    }
  });

  it.each(localOnlyFiles)(
    "refuses to push a history that contains %s",
    (file) => {
      stage(file, "placeholder\n");
      commit("add file");
      git("rm", "--quiet", file);
      commit("remove file");
      const before = remoteRefs();

      const pushed = run("git", ["push", "origin", "main"]);

      expect(pushed.status).not.toBe(0);
      expect(pushed.output).toContain(`  ${file}\n`);
      expect(remoteRefs()).toBe(before);
    }
  );

  it("allows the env example and public files", () => {
    for (const file of shareableFiles) stage(file, "placeholder\n");

    git("commit", "--quiet", "-m", "add shareable files");
    git("push", "--quiet", "origin", "main");

    expect(remoteRefs()).toContain(git("rev-parse", "HEAD").trim());
  });

  it.each([
    ["content", "a.txt", `token = "${fakeToken()}"\n`, "possible secret"],
    ["file names", "prod.env", "placeholder\n", "  prod.env\n"],
  ])(
    "checks the %s of a first commit with log.showRoot=false",
    (_, file, content, report) => {
      git("config", "log.showRoot", "false");
      git("switch", "--quiet", "--orphan", "other");
      stage(file, content);
      commit("add file");
      git("rm", "--quiet", file);
      commit("remove file");

      const result = guard("range", "HEAD");

      expect(result.status, result.output).toBe(1);
      expect(result.output).toContain(report);
    }
  );

  it("installs nothing from a worktree of a bare repository", () => {
    const bare = path.join(dir, "bare.git");
    const worktree = path.join(dir, "bare-worktree");
    git("clone", "--quiet", "--bare", repo, bare);
    git("-C", bare, "worktree", "add", "--quiet", worktree, "main");
    const config = () => git("-C", bare, "config", "--local", "--list");
    const before = config();

    const installed = spawnSync(process.execPath, [hookInstaller], {
      cwd: worktree,
      env,
      encoding: "utf-8",
    });

    expect(installed.status, installed.stderr).toBe(0);
    expect(fs.existsSync(path.join(bare, "secret-guard"))).toBe(false);
    expect(config()).toBe(before);
  });

  describe("installed in a clone", () => {
    const runInstaller = (installer: string) => {
      const result = run(process.execPath, [installer]);
      expect(result.status, result.output).toBe(0);
    };

    beforeEach(() => {
      fs.rmSync(path.join(repo, ".git/hooks"), { recursive: true });
      runInstaller(husky);
      runInstaller(hookInstaller);
    });

    it.each(["an orphan branch", "a branch with only its own pre-commit hook"])(
      "checks commits and pushes on %s",
      (branch) => {
        // Husky alone, as run by npm install on a branch without the check.
        runInstaller(husky);
        git("switch", "--quiet", "--orphan", "old");
        if (branch !== "an orphan branch") {
          stage(".husky/pre-commit", "true\n");
        }
        stage("a.txt", `token = "${fakeToken()}"\n`);
        const before = remoteRefs();

        const committed = run("git", ["commit", "-m", "add file"]);
        commit("add file");
        const pushed = run("git", ["push", "origin", "old"]);

        expect(committed.output).toContain("possible secret");
        expect(committed.status).not.toBe(0);
        expect(pushed.output).toContain("possible secret");
        expect(pushed.status).not.toBe(0);
        expect(remoteRefs()).toBe(before);

        git("reset", "--quiet", "--hard", "origin/main");
        stage("notes.txt", "nothing private\n");
        git("commit", "--quiet", "-m", "add notes");
        git("push", "--quiet", "origin", "old");
      }
    );

    // Synthetic values: Supabase's documented secret key shape and a Groq key.
    // They are assembled here so that this file holds no matching text.
    it.each([
      ["Supabase", `sb_secret_${"NOTAREALKEY".repeat(2)}_00000000`],
      ["Groq", `gsk_${"NOTAREALKEY".repeat(5)}`],
    ])("checks a %s secret key without a variable name", (_, key) => {
      stage("notes.txt", `${key}\n`);

      const committed = run("git", ["commit", "-m", "add notes"]);

      expect(committed.output).toContain("possible secret");
      expect(committed.status).not.toBe(0);
    });

    it("checks commits in a new linked worktree", () => {
      const worktree = path.join(dir, "worktree");
      git("worktree", "add", "--quiet", "-b", "other", worktree);
      fs.writeFileSync(
        path.join(worktree, "a.txt"),
        `token = "${fakeToken()}"\n`
      );
      git("-C", worktree, "add", "a.txt");

      const committed = run("git", ["-C", worktree, "commit", "-m", "add"]);

      expect(committed.output).toContain("possible secret");
      expect(committed.status).not.toBe(0);
    });

    it("checks a merge commit", () => {
      git("switch", "--quiet", "-c", "other");
      stage("a.txt", `token = "${fakeToken()}"\n`);
      commit("add file");
      git("switch", "--quiet", "main");

      const merged = run("git", ["merge", "--no-ff", "--no-edit", "other"]);

      expect(merged.output).toContain("possible secret");
      expect(merged.status).not.toBe(0);
    });

    it.each([".husky", ".git/hooks"])(
      "runs the repository's own hooks from %s",
      (location) => {
        if (location === ".git/hooks") {
          git("config", "--unset", "core.hooksPath");
        }
        const hooks = {
          "pre-commit": "echo ran >committed.txt",
          "commit-msg": 'cat "$1" >message.txt',
          "pre-push": '{ echo "$1"; cat; } >pushed.txt',
        };
        fs.mkdirSync(path.join(repo, location), { recursive: true });
        for (const [name, body] of Object.entries(hooks)) {
          fs.writeFileSync(
            path.join(repo, location, name),
            `#!/bin/sh\n${body}\n`,
            { mode: 0o755 }
          );
        }
        stage("notes.txt", "nothing private\n");

        git("commit", "--quiet", "-m", "add notes");
        git("push", "--quiet", "origin", "main");

        const read = (file: string) =>
          fs.readFileSync(path.join(repo, file), "utf-8");
        expect(read("committed.txt")).toBe("ran\n");
        expect(read("message.txt")).toBe("add notes\n");
        expect(read("pushed.txt")).toMatch(/^origin\nrefs\/heads\/main /);
      }
    );

    it("refuses commits and pushes when the installed check cannot run", () => {
      fs.rmSync(path.join(repo, ".git/secret-guard/secret-guard.sh"));
      const before = remoteRefs();
      stage("notes.txt", "nothing private\n");

      const committed = run("git", ["commit", "-m", "add notes"]);
      commit("add notes");
      const pushed = run("git", ["push", "origin", "main"]);

      expect(committed.status).not.toBe(0);
      expect(pushed.status).not.toBe(0);
      expect(remoteRefs()).toBe(before);
    });
  });

  it("allows a commit that stops tracking a local-only file", () => {
    stage("credentials.json", "placeholder\n");
    commit("add file");
    git("rm", "--quiet", "--cached", "credentials.json");

    const result = guard("staged");

    expect(result.status, result.output).toBe(0);
  });
});
