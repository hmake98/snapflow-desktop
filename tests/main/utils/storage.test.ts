import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StorageManager } from "../../../main/utils/storage";

vi.mock("electron", () => ({ app: { getPath: vi.fn() } }));

describe("StorageManager", () => {
  let baseDir: string;
  let storage: StorageManager;

  beforeEach(async () => {
    // Only the clock is faked, so a run across midnight cannot change the folder.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 5, 12, 0, 0));
    baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "snapflow-test-"));
    storage = new StorageManager(baseDir);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await fs.rm(baseDir, { recursive: true, force: true });
  });

  it("saves a capture under the date and snap ID", async () => {
    const data = Buffer.from("image bytes");

    const filePath = await storage.saveCapture("SF-1", "capture.png", data);

    expect(filePath).toBe(
      path.join(baseDir, "Captures", "2026", "01", "05", "SF-1", "capture.png")
    );
    expect(await fs.readFile(filePath)).toEqual(data);
  });

  it("keeps each signed-in user's captures in a separate folder", async () => {
    storage.setCurrentUser("user-a");
    const first = await storage.saveCapture("SF-1", "a.png", Buffer.from("a"));
    storage.setCurrentUser("user-b");
    const second = await storage.saveCapture("SF-1", "a.png", Buffer.from("b"));

    expect(first).toContain(path.join(baseDir, "Users", "user-a", "Captures"));
    expect(second).toContain(path.join(baseDir, "Users", "user-b", "Captures"));
    expect(await fs.readFile(first, "utf-8")).toBe("a");
  });

  it("returns to the shared folder when the user is cleared", () => {
    storage.setCurrentUser("user-a");
    storage.clearCurrentUser();

    expect(storage.getBaseDir()).toBe(baseDir);
  });

  describe("recognising library files", () => {
    let outside: string;

    beforeEach(async () => {
      outside = await fs.mkdtemp(path.join(os.tmpdir(), "snapflow-other-"));
      await fs.writeFile(path.join(outside, "notes.txt"), "notes");
    });

    afterEach(async () => {
      await fs.rm(outside, { recursive: true, force: true });
    });

    it("accepts a saved capture from any user's folder", async () => {
      storage.setCurrentUser("user-a");
      const filePath = await storage.saveCapture(
        "SF-1",
        "a.png",
        Buffer.from("a")
      );
      storage.setCurrentUser("user-b");

      expect(storage.isLibraryFile(filePath)).toBe(true);
    });

    it("accepts captures when the library folder is itself a link", async () => {
      const link = path.join(outside, "library");
      await fs.symlink(baseDir, link, "junction");
      const linked = new StorageManager(link);
      const filePath = await linked.saveCapture(
        "SF-1",
        "a.png",
        Buffer.from("a")
      );

      expect(linked.isLibraryFile(filePath)).toBe(true);
    });

    // Case-sensitive disks treat these as different files.
    it.runIf(process.platform === "darwin")(
      "accepts a path that differs only in letter case",
      async () => {
        const filePath = await storage.saveCapture(
          "SF-1",
          "a.png",
          Buffer.from("a")
        );

        expect(storage.isLibraryFile(filePath.toLowerCase())).toBe(true);
      }
    );

    it("refuses files elsewhere", () => {
      const filePath = path.join(outside, "notes.txt");

      expect(storage.isLibraryFile(filePath)).toBe(false);
      expect(
        storage.isLibraryFile(
          `${baseDir}${path.sep}${path.relative(baseDir, filePath)}`
        )
      ).toBe(false);
    });

    it("refuses a folder whose name only starts like the library's", async () => {
      const sibling = `${baseDir}-copy`;
      await fs.mkdir(sibling);
      await fs.writeFile(path.join(sibling, "a.png"), "a");

      expect(storage.isLibraryFile(path.join(sibling, "a.png"))).toBe(false);

      await fs.rm(sibling, { recursive: true, force: true });
    });

    it("refuses a link inside the library that leads elsewhere", async () => {
      await fs.symlink(outside, path.join(baseDir, "shortcut"), "junction");

      expect(
        storage.isLibraryFile(path.join(baseDir, "shortcut", "notes.txt"))
      ).toBe(false);
    });

    it("refuses missing, relative and non-text paths", () => {
      expect(storage.isLibraryFile(path.join(baseDir, "missing.png"))).toBe(
        false
      );
      expect(storage.isLibraryFile(baseDir)).toBe(false);
      expect(storage.isLibraryFile("capture.png")).toBe(false);
      expect(storage.isLibraryFile("")).toBe(false);
      expect(storage.isLibraryFile(undefined)).toBe(false);
    });
  });

  it("creates the capture folders", async () => {
    await storage.ensureDirectories();

    expect((await fs.readdir(baseDir)).sort()).toEqual([
      "Captures",
      "screenshots",
    ]);
  });

  it("reads back saved metadata", async () => {
    const metadata = { title: "Broken button", tags: ["ui"] };

    await storage.saveMetadata("SF-1", metadata);

    expect(await storage.loadMetadata("SF-1")).toEqual(metadata);
  });

  it("removes the named snap's folder and leaves others", async () => {
    const kept = await storage.saveCapture("SF-2", "a.png", Buffer.from("a"));
    const removed = await storage.saveCapture(
      "SF-1",
      "a.png",
      Buffer.from("a")
    );

    await storage.deleteIssue("SF-1");

    await expect(fs.access(removed)).rejects.toThrow();
    await expect(fs.access(kept)).resolves.toBeUndefined();
  });

  it("refuses a snap ID that is not a single folder name", async () => {
    for (const id of ["../../escape", "..", "a/b", "a\\b", "", "SF 1"]) {
      await expect(
        storage.saveCapture(id, "capture.png", Buffer.from("x"))
      ).rejects.toThrow("Invalid snap ID");
    }
    await expect(fs.readdir(path.dirname(baseDir))).resolves.not.toContain(
      "escape"
    );
  });

  it("accepts every kind of ID the app generates", () => {
    for (const id of [
      "SF-20260105-120000-0001",
      "SF-1767614400000",
      "debug_0b5c2f0e-7a4d-4b8e-9c1f-2d3e4f5a6b7c",
      "snapshot_0b5c2f0e-7a4d-4b8e-9c1f-2d3e4f5a6b7c",
      "SF-1_screenshot_0",
    ]) {
      expect(() => storage.getCapturePath(id)).not.toThrow();
    }
  });
});
