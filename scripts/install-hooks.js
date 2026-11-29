/* eslint-disable @typescript-eslint/no-require-imports */
// Runs after husky. Installs the secret check in the Git directory of a non-bare
// clone, where it applies to every branch and worktree. core.hooksPath is set in an
// included config file, which takes precedence over the value husky writes.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

// The hooks husky provides, each of which is passed on to the repository's own.
const hooks = [
  "applypatch-msg",
  "commit-msg",
  "post-applypatch",
  "post-checkout",
  "post-commit",
  "post-merge",
  "post-rewrite",
  "pre-applypatch",
  "pre-auto-gc",
  "pre-commit",
  "pre-merge-commit",
  "pre-push",
  "pre-rebase",
  "prepare-commit-msg",
];

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf-8" }).trim();

const commonDir = fs.existsSync(".git") && git("rev-parse", "--git-common-dir");
const isBare = (gitDir) =>
  git("--git-dir", gitDir, "rev-parse", "--is-bare-repository") === "true";

if (commonDir && !isBare(commonDir)) {
  const dir = path.resolve(commonDir, "secret-guard");
  const install = (source, name) =>
    fs.copyFileSync(path.join(__dirname, source), path.join(dir, name));

  fs.mkdirSync(dir, { recursive: true });
  install("secret-guard.sh", "secret-guard.sh");
  install("gitleaks.toml", "gitleaks.toml");
  for (const name of hooks) {
    install("clone-hook.sh", name);
    fs.chmodSync(path.join(dir, name), 0o755);
  }

  git("config", "--file", path.join(dir, "config"), "core.hooksPath", dir);
  git(
    "config",
    "--local",
    "--replace-all",
    "include.path",
    "secret-guard/config",
    "^secret-guard/config$"
  );
}
