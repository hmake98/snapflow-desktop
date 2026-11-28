import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { issueService } from "../../../main/services/issues";
import { syncService } from "../../../main/services/sync";
import { storageManager } from "../../../main/utils/storage";

const saved = vi.hoisted(() => new Map<string, unknown>());
const cloud = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("electron", () => ({ app: { getPath: vi.fn() } }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("electron-store", () => ({
  default: class {
    get(key: string) {
      return JSON.parse(JSON.stringify(saved.get(key)));
    }
    set(key: string, value: unknown) {
      saved.set(key, JSON.parse(JSON.stringify(value)));
    }
  },
}));
vi.mock("../../../main/services/tenant", () => ({ tenantService: {} }));
vi.mock("../../../main/services/workspace", () => ({ workspaceService: {} }));
vi.mock("../../../main/utils/supabase", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {
        select: () => query,
        insert: () => query,
        update: () => query,
        eq: () => query,
        order: async () => ({ data: cloud.rows, error: null }),
        single: async () => ({ data: { id: "history-1" }, error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ error: null }),
      };
      return query;
    },
  }),
}));

let baseDir: string;

function capture(folder: string): Promise<string> {
  return storageManager.saveCapture(folder, "capture.png", Buffer.from(folder));
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

beforeEach(async () => {
  saved.clear();
  saved.set("snaps", []);
  baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "snapflow-pull-"));
  storageManager.setBaseDir(baseDir);
  storageManager.setCurrentUser("user-a");
});

afterEach(async () => {
  storageManager.clearCurrentUser();
  await fs.rm(baseDir, { recursive: true, force: true });
});

describe("pulling a snap that is already saved locally", () => {
  it.each([
    [
      "session data with other paths",
      { screenshotPaths: ["/other-computer/capture.png"] },
    ],
    ["no session data", null],
  ])(
    "keeps the local files when the cloud copy has %s",
    async (_, sessionData) => {
      const shots = [await capture("debug_one"), await capture("debug_two")];
      const snap = await issueService.createSessionSnap(
        "user-a",
        "Login flow",
        {
          sessionId: "session-1",
          duration: 1000,
          screenshotCount: shots.length,
          eventCount: 0,
          screenshotPaths: shots,
          timeline: [],
        }
      );
      cloud.rows = [
        {
          id: snap.id,
          title: "Renamed elsewhere",
          type: "session",
          timestamp: snap.timestamp,
          file_path: "/other-computer/capture.png",
          thumbnail_path: "/other-computer/thumbnail.png",
          created_by: "user-a",
          session_data: sessionData,
        },
      ];

      await syncService.fetchFromCloud("user-a", "ws-1");

      const pulled = issueService.getIssueById(snap.id);
      expect(pulled).toMatchObject({
        title: "Renamed elsewhere",
        filePath: shots[0],
        thumbnailPath: shots[0],
        sessionData: { screenshotPaths: shots },
      });

      await issueService.deleteIssue(snap.id);

      expect(await listFiles(baseDir)).toEqual([]);
    }
  );
});
