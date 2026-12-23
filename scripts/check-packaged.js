/* eslint-disable @typescript-eslint/no-require-imports */
// electron-builder's afterPack hook: stops the build before any installer is made
// if the packaged app holds a possible secret. Uses the check for commits and pushes.
const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const asar = require("@electron/asar");

const guard = path.join(__dirname, "secret-guard.sh");

const stop = (reason) => {
  throw new Error(`Build stopped: ${reason} See docs/secrets.md.`);
};

/** Git for Windows' own sh, which puts the Unix tools the check needs on PATH. */
const shell = () => {
  if (process.platform !== "win32") return "sh";
  const gitCore = execFileSync("git", ["--exec-path"], { encoding: "utf-8" });
  return path.resolve(gitCore.trim(), "../../../bin/sh.exe");
};

/**
 * Moves every file under `from` to a numbered name in `to`, so that none of the
 * scanner's own path exclusions applies. Returns the original names: line n is file n.
 */
const numberFiles = (from, to) => {
  const dependencies = path.join(to, "packaged-dependencies");
  fs.mkdirSync(dependencies, { recursive: true });
  const names = fs
    .readdirSync(from, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.join(entry.parentPath, entry.name));
  return names.map((name, index) => {
    const relative = path.relative(from, name).replaceAll("\\", "/");
    const isDependency = /(^|\/)node_modules\//.test(relative);
    const folder = isDependency ? dependencies : to;
    fs.renameSync(name, path.join(folder, String(index + 1)));
    return relative;
  });
};

/** Checks a packaged app's resources folder, including the files in its archives. */
const checkResources = (resources) => {
  const isArchive = (name) => name.endsWith(".asar");
  const archives = fs
    .readdirSync(resources, { recursive: true })
    .filter(isArchive);
  if (archives.length === 0) {
    stop("no app archive was found, so it could not be checked.");
  }

  // Check a copy in which a folder of its files stands in for each archive.
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "check-packaged-"));
  const copy = path.join(work, "copy");
  const numbered = path.join(work, "numbered");
  const namesFile = path.join(work, "names");
  try {
    fs.cpSync(resources, copy, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source) => !isArchive(source),
    });
    for (const archive of archives) {
      asar.extractAll(
        path.join(resources, archive),
        path.join(copy, `${archive}.contents`)
      );
    }
    const names = numberFiles(copy, numbered);
    fs.writeFileSync(namesFile, names.map((name) => `${name}\n`).join(""));
    const { status, error } = spawnSync(
      shell(),
      [guard, "packaged", numbered, namesFile].map((arg) =>
        arg.replaceAll("\\", "/")
      ),
      { stdio: ["ignore", "inherit", "inherit"] }
    );
    if (error) stop(`the secret check could not run (${error.message}).`);
    if (status !== 0) {
      stop("the packaged app did not pass the secret check (see above).");
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};

module.exports = async ({ appOutDir, packager }) => {
  checkResources(packager.getResourcesDir(appOutDir));
  console.log("Secret check: the packaged app passed.");
};
module.exports.checkResources = checkResources;
