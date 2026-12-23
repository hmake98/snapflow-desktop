import fs from "fs/promises";
import { constants } from "fs";
import path from "path";

const MAX_BYTES = 1024 * 1024;

/** `target` is `dirPath` itself or somewhere inside it. Both must be resolved. */
export function isSameOrInside(dirPath: string, target: string): boolean {
  const relative = path.relative(dirPath, target);
  return (
    relative === "" ||
    (relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative))
  );
}

/**
 * The text of a regular file of reasonable size, or null. Opened read-only and
 * without blocking, so a named pipe in the user's folder cannot hang SnapFlow.
 */
export async function readText(filePath: string): Promise<string | null> {
  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(
      filePath,
      constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)
    );
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    return await handle.readFile("utf-8");
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/** `readText`, refusing a link that leads out of `root`. */
export async function readTextInside(
  root: string,
  filePath: string
): Promise<string | null> {
  try {
    const real = await fs.realpath(filePath);
    return isSameOrInside(root, real) ? await readText(real) : null;
  } catch {
    return null;
  }
}
