import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PendingSessionStore,
  sessionForReview,
  type PendingSession,
} from "../../../main/services/pending-session";
import { storageManager } from "../../../main/utils/storage";

const saved = vi.hoisted(() => new Map<string, unknown>());
// The real store hands out a fresh copy on every read.
const copy = vi.hoisted(
  () =>
    <T>(value: T): T =>
      value === undefined ? value : JSON.parse(JSON.stringify(value))
);

vi.mock("electron", () => ({ app: { getPath: vi.fn() } }));
vi.mock("electron-log", () => ({ default: { warn: vi.fn() } }));
vi.mock("electron-store", () => ({
  default: class {
    constructor(options: { defaults: Record<string, unknown> }) {
      for (const [key, value] of Object.entries(options.defaults)) {
        if (!saved.has(key)) saved.set(key, value);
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

let baseDir: string;

async function sessionWithShot(): Promise<PendingSession> {
  const file = await storageManager.saveCapture(
    "debug_shot-1",
    "capture.png",
    Buffer.from("shot")
  );
  return {
    id: "session-1",
    start_time: 1000,
    end_time: 2000,
    events: [],
    screenshots: [
      { id: "shot-1", timestamp: 1500, file_path: file, trigger: "manual" },
    ],
    timeline: [],
  };
}

beforeEach(async () => {
  saved.clear();
  baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "snapflow-pending-"));
  storageManager.setBaseDir(baseDir);
});

afterEach(async () => {
  await fs.rm(baseDir, { recursive: true, force: true });
});

describe("a session awaiting review", () => {
  it("is still there after the app restarts", async () => {
    const session = await sessionWithShot();
    new PendingSessionStore().save(session);

    expect(new PendingSessionStore().load()).toEqual(session);
  });

  it("is gone once saved as a snap", async () => {
    const store = new PendingSessionStore();
    store.save(await sessionWithShot());
    store.clear();

    expect(new PendingSessionStore().load()).toBeNull();
  });

  it("takes its screenshots with it when discarded", async () => {
    const session = await sessionWithShot();
    const store = new PendingSessionStore();
    store.save(session);

    await store.discard(session);

    expect(store.load()).toBeNull();
    await expect(fs.access(session.screenshots[0].file_path)).rejects.toThrow();
  });

  it("is not replaced by a different session", async () => {
    const first = await sessionWithShot();
    const store = new PendingSessionStore();
    store.save(first);

    expect(store.save({ ...first, id: "session-2" })).toBe(false);
    expect(new PendingSessionStore().load()).toEqual(first);
  });

  it("is ignored when the saved record is damaged", () => {
    saved.set("session", { id: "broken" });

    expect(new PendingSessionStore().load()).toBeNull();
  });

  it("keeps everything a stopped session recorded", async () => {
    const { timeline: _unused, ...stopped } = await sessionWithShot();
    const timeline = [{ timestamp: 1500 }];

    expect(sessionForReview(stopped, timeline)).toEqual({
      ...stopped,
      timeline,
    });
  });
});
