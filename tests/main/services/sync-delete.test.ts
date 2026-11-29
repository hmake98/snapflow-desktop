import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Snap } from "../../../main/services/issues";
import { syncService } from "../../../main/services/sync";

const cloud = vi.hoisted(() => ({
  files: new Set<string>(),
  rows: new Map<string, string>(),
  snaps: [] as unknown[],
  workspaces: [{ id: "ws-1" }],
  storageError: null as { message: string } | null,
  databaseError: null as { message: string } | null,
  afterUpload: () => {},
}));

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("fs/promises", () => ({
  default: {
    access: async () => {},
    readFile: async () => Buffer.from("image"),
  },
}));
vi.mock("../../../main/utils/storage", () => ({
  storageManager: { isLibraryFile: () => true },
}));
vi.mock("../../../main/services/tenant", () => ({
  tenantService: { getTenantByOwner: async () => ({ id: "tenant-1" }) },
}));
vi.mock("../../../main/services/workspace", () => ({
  workspaceService: { listWorkspaces: async () => cloud.workspaces },
}));
vi.mock("../../../main/services/issues", () => ({
  issueService: {
    getIssues: () => (cloud.snaps as Snap[]).slice(),
    getIssueById: (id: string) =>
      (cloud.snaps as Snap[]).find((snap) => snap.id === id),
    updateIssue: async (id: string) => {
      if (!(cloud.snaps as Snap[]).some((snap) => snap.id === id)) {
        throw new Error("Snap not found");
      }
    },
  },
}));
vi.mock("../../../main/utils/supabase", () => ({
  getSupabase: () => ({
    storage: {
      from: () => ({
        list: async (folder: string) => ({
          data: Array.from(cloud.files)
            .filter((file) => file.startsWith(`${folder}/`))
            .map((file) => ({ name: file.slice(folder.length + 1) })),
          error: cloud.storageError,
        }),
        remove: async (paths: string[]) => {
          paths.forEach((path) => cloud.files.delete(path));
          return { error: null };
        },
        upload: async (path: string) => {
          cloud.files.add(path);
          cloud.afterUpload();
          return { error: null };
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: path } }),
      }),
    },
    from: (table: string) => {
      const filters: Record<string, string> = {};
      let deleting = false;
      const query: Record<string, unknown> = {
        select: () => query,
        update: () => query,
        insert: (row: { id?: string; workspace_id: string }) => {
          if (table === "snaps") cloud.rows.set(row.id, row.workspace_id);
          return query;
        },
        delete: () => {
          deleting = true;
          return query;
        },
        eq: (column: string, value: string) => {
          filters[column] = value;
          return query;
        },
        single: async () => ({
          data: table === "sync_history" ? { id: "history-1" } : null,
          error: null,
        }),
        then: (resolve: (value: unknown) => void) => {
          const matches = cloud.rows.get(filters.id) === filters.workspace_id;
          if (deleting && !cloud.databaseError && matches) {
            cloud.rows.delete(filters.id);
          }
          resolve({ error: deleting ? cloud.databaseError : null });
        },
      };
      return query;
    },
  }),
}));

function session(id: string): Snap {
  return {
    id,
    title: "Login flow",
    type: "session",
    timestamp: "2026-01-05T12:00:00.000Z",
    filePath: "/library/debug_one/capture.png",
    thumbnailPath: "/library/debug_one/capture.png",
    syncStatus: "local",
    userId: "user-a",
    workspaceId: "ws-1",
    sessionData: {
      sessionId: "session-1",
      duration: 1000,
      screenshotCount: 2,
      eventCount: 0,
      screenshotPaths: [
        "/library/debug_one/capture.png",
        "/library/debug_two/capture.png",
      ],
      timeline: [],
    },
  };
}

function uploaded(id: string): string[] {
  return [
    `user-a/${id}/capture.png`,
    `user-a/${id}_thumbnail/capture.png`,
    `user-a/${id}_screenshot_0/capture.png`,
    `user-a/${id}_screenshot_1/capture.png`,
  ];
}

beforeEach(() => {
  cloud.files = new Set(uploaded("SF-1").concat(uploaded("SF-10")));
  cloud.rows = new Map([
    ["SF-1", "ws-1"],
    ["SF-10", "ws-1"],
  ]);
  cloud.snaps = [];
  cloud.workspaces = [{ id: "ws-1" }];
  cloud.storageError = null;
  cloud.databaseError = null;
  cloud.afterUpload = () => {};
});

describe("deleting the cloud copy of a snap", () => {
  it("removes the image, thumbnail and session screenshots", async () => {
    const warnings = await syncService.deleteFromCloud(
      "user-a",
      session("SF-1")
    );

    expect(Array.from(cloud.files)).toEqual(uploaded("SF-10"));
    expect(Array.from(cloud.rows.keys())).toEqual(["SF-10"]);
    expect(warnings).toEqual([]);
  });

  it.each([
    ["in another of the owner's workspaces", [{ id: "ws-1" }]],
    ["for a member who owns no workspace", []],
  ])("removes the record of a snap %s", async (_, owned) => {
    cloud.workspaces = owned;
    cloud.rows.set("SF-1", "ws-2");

    const warnings = await syncService.deleteFromCloud("user-a", {
      ...session("SF-1"),
      workspaceId: "ws-2",
    });

    expect(Array.from(cloud.rows.keys())).toEqual(["SF-10"]);
    expect(warnings).toEqual([]);
  });

  it("removes the files and reports the record when no workspace can be found", async () => {
    cloud.workspaces = [];

    const warnings = await syncService.deleteFromCloud("user-a", {
      ...session("SF-1"),
      workspaceId: undefined,
    });

    expect(Array.from(cloud.files)).toEqual(uploaded("SF-10"));
    expect(warnings).toEqual([
      "Cloud copies may remain (cloud record: no workspace found)",
    ]);
  });

  it("reports files that could not be removed", async () => {
    cloud.storageError = { message: "offline" };

    const warnings = await syncService.deleteFromCloud(
      "user-a",
      session("SF-1")
    );

    expect(warnings).toEqual([
      "Cloud copies may remain (cloud files: offline)",
    ]);
  });

  it("reports a record that could not be removed", async () => {
    cloud.databaseError = { message: "refused" };

    const warnings = await syncService.deleteFromCloud(
      "user-a",
      session("SF-1")
    );

    expect(warnings).toEqual([
      "Cloud copies may remain (cloud record: refused)",
    ]);
  });

  it("is not undone by an upload already in progress", async () => {
    cloud.files = new Set();
    cloud.rows = new Map();
    cloud.snaps = [session("SF-1")];
    cloud.afterUpload = () => {
      cloud.snaps = [];
    };

    const result = await syncService.syncAllToCloud("user-a", "ws-1");

    expect(Array.from(cloud.files)).toEqual([]);
    expect(Array.from(cloud.rows.keys())).toEqual([]);
    expect(result).toMatchObject({ syncedCount: 0, failedCount: 0 });
  });

  it("does not upload a snap deleted before its turn", async () => {
    cloud.files = new Set();
    cloud.rows = new Map();
    cloud.snaps = [session("SF-1"), session("SF-2")];
    cloud.afterUpload = () => {
      cloud.snaps = (cloud.snaps as Snap[]).filter((s) => s.id === "SF-1");
    };

    await syncService.syncAllToCloud("user-a", "ws-1");

    expect(Array.from(cloud.files)).toEqual(uploaded("SF-1"));
    expect(Array.from(cloud.rows.keys())).toEqual(["SF-1"]);
  });
});
