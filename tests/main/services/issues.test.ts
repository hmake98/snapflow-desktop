import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IssueService,
  SnapService,
  snapEditsFromWindow,
  type Snap,
} from "../../../main/services/issues";
import { storageManager } from "../../../main/utils/storage";
import type { CaptureContext } from "../../../main/services/capture-context";

const saved = vi.hoisted(() => new Map<string, unknown>());
// The real store hands out a fresh copy on every read.
const copy = vi.hoisted(
  () =>
    <T>(value: T): T =>
      value === undefined ? value : JSON.parse(JSON.stringify(value))
);

vi.mock("electron", () => ({ app: { getPath: vi.fn() } }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("electron-store", () => ({
  default: class {
    constructor(options: { defaults: Record<string, unknown> }) {
      for (const [key, value] of Object.entries(options.defaults)) {
        saved.set(key, copy(value));
      }
    }
    get(key: string) {
      return copy(saved.get(key));
    }
    set(key: string, value: unknown) {
      saved.set(key, copy(value));
    }
  },
}));

const service = new SnapService();
let baseDir: string;

function onDay(day: number): void {
  vi.setSystemTime(new Date(2026, 0, day, 12, 0, 0));
}

function capture(folder: string, fileName = "capture.png"): Promise<string> {
  return storageManager.saveCapture(folder, fileName, Buffer.from(folder));
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

function keypress(key: string, timestamp: number) {
  return {
    timestamp,
    event: { id: `e${timestamp}`, type: "keypress", data: { key } },
    screenshot: null,
    description: `Key: ${key}`,
  };
}

function sessionData(screenshotPaths: string[], keys: string[] = []) {
  return {
    sessionId: "session-1",
    duration: 1000,
    screenshotCount: screenshotPaths.length,
    eventCount: keys.length,
    screenshotPaths,
    timeline: keys.map(keypress),
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onDay(5);
  saved.clear();
  saved.set("snaps", []);
  baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "snapflow-test-"));
  storageManager.setBaseDir(baseDir);
  storageManager.setCurrentUser("user-a");
});

afterEach(async () => {
  vi.useRealTimers();
  storageManager.clearCurrentUser();
  await fs.rm(baseDir, { recursive: true, force: true });
});

describe("deleting a snap", () => {
  it("leaves no file of a screenshot edited on a later day", async () => {
    const image = await capture("SF-temp");
    const thumbnail = await capture("SF-temp", "thumbnail.png");
    const snap = await service.createSnap(
      "user-a",
      "Broken button",
      "screenshot",
      image,
      undefined,
      thumbnail
    );
    onDay(9);
    await service.updateSnap(snap.id, { title: "Renamed" });
    onDay(20);

    await service.deleteSnap(snap.id);

    expect(await listFiles(baseDir)).toEqual([]);
    expect(service.getSnaps()).toEqual([]);
  });

  it("leaves no file of a session", async () => {
    const shots = [await capture("debug_one"), await capture("debug_two")];
    const snap = await service.createSessionSnap(
      "user-a",
      "Login flow",
      sessionData(shots)
    );
    onDay(9);

    await service.deleteSnap(snap.id);

    expect(await listFiles(baseDir)).toEqual([]);
  });

  it("removes copies even when the saved paths point elsewhere", async () => {
    await capture("SF-cloud");
    await capture("SF-cloud_screenshot_0");
    onDay(6);
    await capture("SF-cloud_screenshot_1");
    service.replaceAllSnaps([
      {
        id: "SF-cloud",
        title: "From another computer",
        type: "session",
        timestamp: new Date().toISOString(),
        filePath: "/other-computer/capture.png",
        syncStatus: "synced",
        userId: "user-a",
        sessionData: sessionData(["/other-computer/capture.png", ""]),
      },
    ]);

    await service.deleteSnap("SF-cloud");

    expect(await listFiles(baseDir)).toEqual([]);
  });

  it("removes files saved while another user folder was active", async () => {
    storageManager.clearCurrentUser();
    const image = await capture("SF-temp");
    storageManager.setCurrentUser("user-a");
    const snap = await service.createSnap(
      "user-a",
      "Early capture",
      "screenshot",
      image
    );
    storageManager.setCurrentUser("user-b");

    await service.deleteSnap(snap.id);

    expect(await listFiles(baseDir)).toEqual([]);
  });

  it("keeps the files of other snaps and files outside the library", async () => {
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "outside-"));
    const outside = path.join(outsideDir, "photo.png");
    await fs.writeFile(outside, "mine");
    const shared = await capture("debug_shared");
    const kept = await service.createSnap(
      "user-a",
      "Kept",
      "screenshot",
      shared
    );
    const removed = await service.createSessionSnap(
      "user-a",
      "Removed",
      sessionData([shared, outside])
    );

    await service.deleteSnap(removed.id);

    expect(await fs.readFile(shared, "utf-8")).toBe("debug_shared");
    expect(await fs.readFile(outside, "utf-8")).toBe("mine");
    expect(service.getSnaps().map((snap) => snap.id)).toEqual([kept.id]);
    await fs.rm(outsideDir, { recursive: true, force: true });
  });

  it("keeps the snap listed when a file cannot be removed", async () => {
    const image = await capture("SF-temp");
    const snap = await service.createSnap(
      "user-a",
      "Locked",
      "screenshot",
      image
    );
    const rm = vi
      .spyOn(fs, "rm")
      .mockRejectedValueOnce(new Error("file is locked"));

    await expect(service.deleteSnap(snap.id)).rejects.toThrow("file is locked");

    expect(service.getSnaps()).toHaveLength(1);
    rm.mockRestore();
  });
});

describe("typed text in session activity", () => {
  const keys = ["Q", "7", "Space", "Semicolon", "Shift", "Backspace", "Enter"];

  function recordedKeys(snap: Snap | Record<string, any>) {
    return (snap.sessionData as ReturnType<typeof sessionData>).timeline.map(
      (entry) => entry.event.data.key
    );
  }

  async function metadataFiles() {
    const files = (await listFiles(baseDir)).filter((file) =>
      file.endsWith("meta.json")
    );
    return Promise.all(
      files.map(async (file) => JSON.parse(await fs.readFile(file, "utf-8")))
    );
  }

  it("is left out when a session is saved", async () => {
    const snap = await service.createSessionSnap(
      "user-a",
      "Login flow",
      sessionData([], keys)
    );

    expect(recordedKeys(service.getSnapById(snap.id))).toEqual(["Enter"]);
    expect(snap.sessionData.eventCount).toBe(1);
    expect((await metadataFiles()).map(recordedKeys)).toEqual([["Enter"]]);
  });

  it("is left out when an older session is updated", async () => {
    service.replaceAllSnaps([
      {
        id: "SF-cloud",
        title: "Older version",
        type: "session",
        timestamp: new Date().toISOString(),
        filePath: "",
        syncStatus: "synced",
        userId: "user-a",
        sessionData: sessionData([], keys),
      },
    ]);

    await service.updateSnap("SF-cloud", { title: "Renamed" });
    expect(recordedKeys(service.getSnapById("SF-cloud"))).toEqual(["Enter"]);

    await service.updateSnap("SF-cloud", {
      sessionData: sessionData([], keys),
    });
    expect(recordedKeys(service.getSnapById("SF-cloud"))).toEqual(["Enter"]);
  });

  it("cleans the other files and tries again when one cannot be read", async () => {
    const earlier = { id: "SF-old", sessionData: sessionData([], keys) };
    await capture("SF-damaged", "meta.json");
    await storageManager.saveMetadata("SF-old", earlier);

    await expect(service.removeRecordedText()).rejects.toThrow(SyntaxError);

    expect(recordedKeys(await storageManager.loadMetadata("SF-old"))).toEqual([
      "Enter",
    ]);
    expect(saved.get("typedTextRemoved")).toBeFalsy();
  });

  it("is removed from sessions saved earlier", async () => {
    const earlier = {
      id: "SF-old",
      title: "Saved earlier",
      type: "session",
      userId: "user-a",
      sessionData: sessionData([], keys),
    };
    saved.set("snaps", [earlier]);
    await storageManager.saveMetadata("SF-old", earlier);
    onDay(9);
    await storageManager.saveMetadata("SF-old", earlier);
    storageManager.clearCurrentUser();
    await storageManager.saveMetadata("SF-gone", earlier);

    await service.removeRecordedText();

    const [snap] = service.getSnaps();
    expect(recordedKeys(snap)).toEqual(["Enter"]);
    expect(snap.sessionData.eventCount).toBe(1);
    expect((await metadataFiles()).map(recordedKeys)).toEqual([
      ["Enter"],
      ["Enter"],
      ["Enter"],
    ]);
  });
});

describe("snap changes from the app window", () => {
  it("keeps only title, description and tags", () => {
    expect(
      snapEditsFromWindow({
        title: "Renamed",
        description: "",
        tags: ["ui"],
        filePath: "/etc/passwd",
        thumbnailPath: "/etc/hosts",
        syncedTo: [],
        userId: "someone-else",
      })
    ).toEqual({ title: "Renamed", description: "", tags: ["ui"] });
  });

  it("refuses fields of the wrong type", () => {
    expect(() => snapEditsFromWindow({ title: 5 })).toThrow();
    expect(() => snapEditsFromWindow({ tags: "ui" })).toThrow();
    expect(() => snapEditsFromWindow({ tags: [1] })).toThrow();
  });

  it("creates a snap only from files in the library", async () => {
    const issues = new IssueService();
    const image = await capture("SF-new");
    const outside = path.join(os.tmpdir(), "outside.png");

    await expect(
      issues.createIssue("user-a", "Outside", "screenshot", outside)
    ).rejects.toThrow("SnapFlow library");
    await expect(
      issues.createIssue("user-a", "Thumb", "screenshot", image, "", outside)
    ).rejects.toThrow("SnapFlow library");
    expect(service.getSnaps()).toEqual([]);

    const snap = await issues.createIssue(
      "user-a",
      "Inside",
      "screenshot",
      image
    );
    expect(snap.filePath).toBe(image);
  });
});

function captureContext(note?: string): CaptureContext {
  return {
    schemaVersion: 1,
    capturedAt: "2026-01-05T12:00:00.000Z",
    environment: {
      os: "macOS 25.0.0",
      displays: [{ width: 1512, height: 982, scale: 2 }],
      locale: "en-US",
      appVersion: "1.3.0",
    },
    annotations: [],
    steps: [],
    console: [],
    network: [],
    logs: [],
    code: [],
    redactions: 0,
    ...(note ? { note } : {}),
  };
}

describe("a snap's capture context", () => {
  it("is saved beside the snap's metadata, redacted", async () => {
    const image = await capture("SF-temp");
    const snap = await service.createSnap(
      "user-a",
      "Total wrong",
      "screenshot",
      image,
      undefined,
      undefined,
      "ws-1",
      captureContext("Mail jane@example.com the receipt")
    );

    expect(snap.contextPath).toBe(
      path.join(storageManager.getCapturePath(snap.id), "context.json")
    );
    const written = JSON.parse(await fs.readFile(snap.contextPath, "utf-8"));
    expect(written).toMatchObject({ schemaVersion: 1, redactions: 1 });
    expect(written.note).toBe("Mail [redacted] the receipt");
    expect(service.getSnapById(snap.id)?.contextPath).toBe(snap.contextPath);
  });

  it("is saved for a session, and removed with it", async () => {
    const shots = [await capture("debug_one")];
    const snap = await service.createSessionSnap(
      "user-a",
      "Login flow",
      sessionData(shots),
      undefined,
      "ws-1",
      captureContext()
    );
    expect(snap.contextPath).toBeTruthy();

    await service.deleteSnap(snap.id);
    expect(await listFiles(baseDir)).toEqual([]);
  });

  it("never stops the snap from being saved", async () => {
    const image = await capture("SF-temp");
    vi.spyOn(storageManager, "saveCapture").mockRejectedValueOnce(
      new Error("disk full")
    );

    const snap = await service.createSnap(
      "user-a",
      "Still saved",
      "screenshot",
      image,
      undefined,
      undefined,
      "ws-1",
      captureContext()
    );

    expect(snap.contextPath).toBeUndefined();
    expect(service.getSnaps("user-a", "ws-1").map((s) => s.id)).toEqual([
      snap.id,
    ]);
  });

  it("is absent from snaps saved before it existed, which still open", async () => {
    const image = await capture("SF-old");
    service.replaceAllSnaps([
      {
        id: "SF-old",
        title: "Old",
        type: "screenshot",
        timestamp: "2025-01-01T00:00:00.000Z",
        filePath: image,
        syncStatus: "local",
        userId: "user-a",
        workspaceId: "ws-1",
      },
    ]);

    const [old] = service.getSnaps("user-a", "ws-1");
    expect(old.id).toBe("SF-old");
    expect(old.contextPath).toBeUndefined();
    const updated = await service.updateSnap("SF-old", { title: "Renamed" });
    expect(updated.contextPath).toBeUndefined();
  });
});
