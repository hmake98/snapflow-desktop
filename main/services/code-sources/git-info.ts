import fs from "fs/promises";
import path from "path";
import { readText } from "./read-text";

export interface GitInfo {
  git: boolean;
  /** Top folder of the repository, when the source is a folder inside it. */
  gitRoot?: string;
  defaultBranch?: string;
  repo?: { owner: string; name: string };
}

const GITHUB_REMOTE =
  /^(?:(?:https?|git):\/\/(?:[^@/]+@)?(?:www\.)?github\.com\/|ssh:\/\/(?:[^@/]+@)?(?:ssh\.)?github\.com(?::\d+)?\/|(?:[^@/:]+@)?github\.com:\/?)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;

/** Owner and name only: a remote URL can carry a token, which is not kept. */
export function parseGitHubRemote(
  url: string
): { owner: string; name: string } | undefined {
  const match = GITHUB_REMOTE.exec(url.trim());
  return match ? { owner: match[1], name: match[2] } : undefined;
}

function originUrl(config: string): string | undefined {
  let inOrigin = false;
  for (const line of config.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      inOrigin = /^\s*\[\s*remote\s+"origin"\s*\]/i.test(line);
      continue;
    }
    const value = inOrigin && /^\s*url\s*=(.+)$/i.exec(line);
    if (value) return value[1].trim().replace(/^"(.*)"$/, "$1");
  }
  return undefined;
}

/** The git folder `<dir>/.git` leads to, following a worktree or submodule file. */
async function gitDirOf(dir: string): Promise<string | null> {
  const dotGit = path.join(dir, ".git");
  let gitDir = dotGit;
  try {
    if (!(await fs.stat(dotGit)).isDirectory()) {
      const link = /^gitdir:(.+)$/m.exec((await readText(dotGit)) ?? "");
      if (!link) return null;
      gitDir = path.resolve(dir, link[1].trim());
    }
  } catch {
    return null;
  }
  return (await readText(path.join(gitDir, "HEAD"))) === null ? null : gitDir;
}

async function defaultBranch(
  gitDir: string,
  commonDir: string
): Promise<string | undefined> {
  const remoteHead = /^ref: refs\/remotes\/origin\/(\S+)/.exec(
    (await readText(path.join(commonDir, "refs/remotes/origin/HEAD"))) ?? ""
  );
  if (remoteHead) return remoteHead[1];

  const packed = (await readText(path.join(commonDir, "packed-refs"))) ?? "";
  for (const branch of ["main", "master"]) {
    const loose = await readText(path.join(commonDir, "refs/heads", branch));
    const isPacked = packed
      .split(/\r?\n/)
      .some((line) => line.endsWith(` refs/heads/${branch}`));
    if (loose !== null || isPacked) return branch;
  }

  const head = /^ref: refs\/heads\/(\S+)/.exec(
    (await readText(path.join(gitDir, "HEAD"))) ?? ""
  );
  // Repositories using reftable keep this placeholder instead of a real branch.
  return head && head[1] !== ".invalid" ? head[1] : undefined;
}

/**
 * What git knows about a folder, read from its files. The `git` program is not
 * run: it may rewrite the index, and a repository's config can make it start
 * other programs. Looks upwards, as git does, but never as far as `home`.
 */
export async function readGitInfo(
  folder: string,
  home: string
): Promise<GitInfo> {
  for (let dir = folder; dir !== home; dir = path.dirname(dir)) {
    const gitDir = await gitDirOf(dir);
    if (gitDir) {
      const common = await readText(path.join(gitDir, "commondir"));
      const commonDir = common ? path.resolve(gitDir, common.trim()) : gitDir;
      const url = originUrl(
        (await readText(path.join(commonDir, "config"))) ?? ""
      );
      return {
        git: true,
        gitRoot: dir === folder ? undefined : dir,
        defaultBranch: await defaultBranch(gitDir, commonDir),
        repo: url ? parseGitHubRemote(url) : undefined,
      };
    }
    if (path.dirname(dir) === dir) break;
  }
  return { git: false };
}
