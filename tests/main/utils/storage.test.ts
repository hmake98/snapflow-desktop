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
});
