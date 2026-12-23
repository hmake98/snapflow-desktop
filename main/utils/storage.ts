import { app } from "electron";
import path from "path";
import fs from "fs/promises";
import { realpathSync } from "fs";
import { format } from "date-fns";

// One path segment: every ID the app generates fits, and none can climb out
// of the capture folder.
const SNAP_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isSnapId(value: unknown): value is string {
  return typeof value === "string" && SNAP_ID.test(value);
}

function isInside(dirPath: string, target: string): boolean {
  const relative = path.relative(dirPath, target);
  return (
    relative !== "" &&
    relative.split(path.sep)[0] !== ".." &&
    !path.isAbsolute(relative)
  );
}

export class StorageManager {
  private baseDir: string;
  private currentUserId: string | null = null;

  constructor(customPath?: string) {
    // Delay initialization until app is ready
    if (customPath) {
      this.baseDir = customPath;
    } else {
      // Will be initialized in ensureDirectories
      this.baseDir = "";
    }
  }

  /**
   * Set the current user ID for user-specific storage paths
   */
  setCurrentUser(userId: string): void {
    this.currentUserId = userId;
  }

  /**
   * Clear the current user
   */
  clearCurrentUser(): void {
    this.currentUserId = null;
  }

  /**
   * Get user-specific base directory
   */
  private getUserBaseDir(): string {
    const rootDir = this.getRootDir();

    // If we have a user ID, use user-specific folder
    if (this.currentUserId) {
      return path.join(rootDir, "Users", this.currentUserId);
    }

    // Fallback to base directory (for backward compatibility or when no user is logged in)
    return rootDir;
  }

  /** SnapFlow's library folder, shared by every user folder. */
  getRootDir(): string {
    if (!this.baseDir) {
      this.baseDir = path.join(app.getPath("home"), "SnapFlow");
    }
    return this.baseDir;
  }

  async ensureDirectories() {
    if (!this.baseDir) {
      this.baseDir = path.join(app.getPath("home"), "SnapFlow");
    }

    const userBaseDir = this.getUserBaseDir();
    await fs.mkdir(userBaseDir, { recursive: true });
    await fs.mkdir(path.join(userBaseDir, "Captures"), { recursive: true });
    await fs.mkdir(path.join(userBaseDir, "screenshots"), { recursive: true });
  }

  getCapturePath(issueId: string): string {
    if (!isSnapId(issueId)) {
      throw new Error("Invalid snap ID");
    }
    const now = new Date();
    const year = format(now, "yyyy");
    const month = format(now, "MM");
    const day = format(now, "dd");

    const userBaseDir = this.getUserBaseDir();
    return path.join(userBaseDir, "Captures", year, month, day, issueId);
  }

  async createIssueDirectory(issueId: string): Promise<string> {
    const dirPath = this.getCapturePath(issueId);
    await fs.mkdir(dirPath, { recursive: true });
    return dirPath;
  }

  async saveCapture(
    issueId: string,
    fileName: string,
    data: Buffer
  ): Promise<string> {
    const dirPath = await this.createIssueDirectory(issueId);
    const filePath = path.join(dirPath, fileName);
    await fs.writeFile(filePath, data);
    return filePath;
  }

  async saveMetadata(
    issueId: string,
    metadata: Record<string, unknown>
  ): Promise<string> {
    const dirPath = await this.createIssueDirectory(issueId);
    const metaPath = path.join(dirPath, "meta.json");
    await fs.writeFile(metaPath, JSON.stringify(metadata, null, 2));
    return metaPath;
  }

  async loadMetadata(issueId: string): Promise<Record<string, unknown>> {
    const dirPath = this.getCapturePath(issueId);
    const metaPath = path.join(dirPath, "meta.json");
    const data = await fs.readFile(metaPath, "utf-8");
    return JSON.parse(data);
  }

  /**
   * Remove every file a snap owns, whichever day or user folder it was written
   * to: folders named after the snap, plus the capture folders holding the
   * files it refers to. Files another snap still uses, and files outside the
   * library, are left alone.
   */
  async deleteIssue(
    issueId: string,
    filePaths: string[] = [],
    pathsInUse: string[] = []
  ): Promise<void> {
    const resolveAll = (paths: string[]) =>
      paths.filter(Boolean).map((filePath) => path.resolve(filePath));
    const inUse = new Set(resolveAll(pathsInUse));
    const referenced = resolveAll(filePaths);
    const referencedDirs = referenced.map((filePath) => path.dirname(filePath));
    const screenshotPrefix = `${issueId}_screenshot_`;

    for (const dirPath of await this.listCaptureFolders()) {
      const name = path.basename(dirPath);
      const ownedByName = name === issueId || name.startsWith(screenshotPrefix);
      if (!ownedByName && referencedDirs.indexOf(dirPath) === -1) continue;

      const files = (await fs.readdir(dirPath)).map((file) =>
        path.join(dirPath, file)
      );
      if (!files.some((file) => inUse.has(file))) {
        await fs.rm(dirPath, { recursive: true, force: true });
        continue;
      }
      for (const file of referenced) {
        if (path.dirname(file) === dirPath && !inUse.has(file)) {
          await fs.rm(file, { force: true });
        }
      }
    }
  }

  /**
   * Apply `update` to every saved meta.json, rewriting those it changes. A file
   * that fails does not stop the rest; the first failure is thrown at the end.
   */
  async updateAllMetadata(
    update: (metadata: Record<string, unknown>) => Record<string, unknown>
  ): Promise<void> {
    let failure: Error | null = null;
    for (const dirPath of await this.listCaptureFolders()) {
      const metaPath = path.join(dirPath, "meta.json");
      try {
        const metadata = JSON.parse(await fs.readFile(metaPath, "utf-8"));
        const updated = update(metadata);
        if (updated !== metadata) {
          await fs.writeFile(metaPath, JSON.stringify(updated, null, 2));
        }
      } catch (error) {
        if (error.code !== "ENOENT") failure ??= error;
      }
    }
    if (failure) throw failure;
  }

  /**
   * True when `filePath` exists inside the SnapFlow library, in any user's
   * folder, once links are resolved.
   */
  isLibraryFile(filePath: unknown): boolean {
    if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
      return false;
    }
    const rootDir = path.resolve(this.getRootDir());
    // Compared as text first, so a path elsewhere is never looked up on disk.
    // Letter case is settled below: snapflow:// URLs arrive partly lowercased.
    const target = path.resolve(filePath);
    if (!isInside(rootDir.toLowerCase(), target.toLowerCase())) return false;
    try {
      return isInside(
        realpathSync.native(rootDir),
        realpathSync.native(filePath)
      );
    } catch {
      return false;
    }
  }

  /** Every `Captures/yyyy/MM/dd/<name>` folder, across all user folders. */
  private async listCaptureFolders(): Promise<string[]> {
    const rootDir = path.resolve(this.getRootDir());
    const userDirs = await this.listDirectories(path.join(rootDir, "Users"));

    let folders = [rootDir, ...userDirs].map((dir) =>
      path.join(dir, "Captures")
    );
    // year → month → day → capture folder
    for (let depth = 0; depth < 4; depth++) {
      const children = await Promise.all(
        folders.map((dir) => this.listDirectories(dir))
      );
      folders = ([] as string[]).concat(...children);
    }
    return folders;
  }

  private async listDirectories(dirPath: string): Promise<string[]> {
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(dirPath, entry.name));
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  getBaseDir(): string {
    return this.getUserBaseDir();
  }

  setBaseDir(newPath: string): void {
    this.baseDir = newPath;
  }

  /**
   * Get the current user ID
   */
  getCurrentUserId(): string | null {
    return this.currentUserId;
  }

  /**
   * Get path for a thumbnail
   */
  getThumbnailPath(issueId: string): string {
    const dirPath = this.getCapturePath(issueId);
    return path.join(dirPath, "thumbnail.png");
  }

  /**
   * Save a thumbnail image
   */
  async saveThumbnail(issueId: string, data: Buffer): Promise<string> {
    const dirPath = await this.createIssueDirectory(issueId);
    const filePath = path.join(dirPath, "thumbnail.png");
    await fs.writeFile(filePath, data);
    return filePath;
  }
}

export const storageManager = new StorageManager();
