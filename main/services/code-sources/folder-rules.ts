import fs from "fs/promises";
import path from "path";
import { isSameOrInside } from "./read-text";

export interface ProtectedFolders {
  home: string;
  /** SnapFlow's own data and library folders. */
  own: string[];
}

const NOT_FOUND =
  "SnapFlow cannot find this folder. It may have been moved, renamed or deleted, or its drive is not connected.";
const NOT_ALLOWED =
  "SnapFlow is not allowed to read this folder. Allow access in your computer's privacy settings, then try again.";

/** Resolved if it exists, so it can be compared with other resolved paths. */
export async function realPath(folder: string): Promise<string> {
  try {
    return await fs.realpath(folder);
  } catch {
    return path.resolve(folder);
  }
}

/** The top of a disk, or of another drive attached inside this one's folders. */
async function isDriveRoot(folder: string): Promise<boolean> {
  const parent = path.dirname(folder);
  if (parent === folder) return true;
  const [own, above] = await Promise.all([fs.stat(folder), fs.stat(parent)]);
  return own.dev !== above.dev;
}

/**
 * The real path of a folder that may be a Code Source. Refuses the home
 * folder, the top of a drive and SnapFlow's own folders, and any folder that
 * holds one of them, since agents may read everything inside a source.
 */
export async function resolveSourceFolder(
  folder: string,
  protectedFolders: ProtectedFolders
): Promise<string> {
  if (typeof folder !== "string" || !path.isAbsolute(folder)) {
    throw new Error("Choose a folder on this computer.");
  }

  let real: string;
  try {
    real = await fs.realpath(folder);
    if (!(await fs.stat(real)).isDirectory()) {
      throw new Error("Choose a folder, not a file.");
    }
    const dir = await fs.opendir(real);
    try {
      await dir.read();
    } finally {
      await dir.close();
    }
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      throw new Error(NOT_FOUND, { cause: error });
    }
    if (error.code === "EACCES" || error.code === "EPERM") {
      throw new Error(NOT_ALLOWED, { cause: error });
    }
    throw error;
  }

  const home = await realPath(protectedFolders.home);
  if (real === home) {
    throw new Error(
      "Your home folder holds far more than code. Choose the project's folder inside it."
    );
  }
  if (await isDriveRoot(real)) {
    throw new Error(
      "This is the top of a drive. Choose the project's folder inside it."
    );
  }
  if (isSameOrInside(real, home)) {
    throw new Error(
      "This folder holds your home folder. Choose the project's own folder."
    );
  }
  for (const own of await Promise.all(protectedFolders.own.map(realPath))) {
    if (isSameOrInside(own, real) || isSameOrInside(real, own)) {
      throw new Error(
        "SnapFlow keeps its own data here. Choose the project's own folder."
      );
    }
  }
  return real;
}
