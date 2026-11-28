import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectorService } from "../../../main/services/connectors";
import { issueService } from "../../../main/services/issues";
import { trackerSyncService } from "../../../main/services/tracker-sync";
import type { Connector } from "../../../renderer/types";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("axios", () => ({ default: http }));
vi.mock("electron-store", () => ({
  default: class {
    data: Record<string, string> = {};
    get(key: string) {
      return JSON.parse(this.data[key] ?? "[]");
    }
    set(key: string, value: unknown) {
      this.data[key] = JSON.stringify(value);
    }
  },
}));
vi.mock("../../../main/utils/storage", () => ({
  storageManager: { saveMetadata: vi.fn(), deleteIssue: vi.fn() },
}));
vi.mock("../../../main/services/zoho", () => ({ zohoService: {} }));
vi.mock("../../../main/utils/supabase", () => ({ getSupabase: vi.fn() }));

const github = {
  id: "gh",
  type: "github",
  enabled: true,
  config: { owner: "acme", repo: "app", accessToken: "token" },
} as unknown as Connector;

describe("saving a snap linked to GitHub", () => {
  let remote: { title: string; body: string };
  let labelRequests: string[][];
  let id: string;

  async function save(updates: {
    title?: string;
    description?: string;
    tags?: string[];
  }) {
    const previous = issueService.getIssueById(id);
    const edited = await issueService.updateIssue(id, updates);
    return trackerSyncService.pushEdit(previous, edited);
  }

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.spyOn(connectorService, "getConnectorById").mockResolvedValue(github);
    labelRequests = [];
    http.post.mockImplementation(async (url: string, data: any) => {
      if (url.endsWith("/labels")) {
        labelRequests.push(data.labels);
        return { data: [] };
      }
      remote = { title: data.title, body: data.body };
      return {
        data: { ...remote, number: 7, html_url: "acme/app/issues/7" },
      };
    });
    http.get.mockImplementation(async () => ({ data: { ...remote } }));
    http.patch.mockImplementation(async (_url: string, data: any) => {
      Object.assign(remote, data);
      return { data: { ...remote } };
    });

    const snap = await issueService.createSnap(
      "user",
      "Crash",
      "screenshot",
      "",
      "It crashes"
    );
    id = snap.id;
    await trackerSyncService.syncToGitHub(id, github);
  });

  it("keeps sending edits after saves overlap", async () => {
    let release: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    http.patch.mockImplementationOnce(async (_url: string, data: any) => {
      await slow;
      Object.assign(remote, data);
      return { data: { ...remote } };
    });

    const saves = [
      save({ description: "On save" }),
      save({ title: "Crash on save" }),
      save({ title: "Crash on every save" }),
    ];
    await new Promise((resolve) => setTimeout(resolve));
    release();
    const warnings = await Promise.all(saves);
    warnings.push(await save({ title: "Fixed title" }));

    expect(warnings.flat()).toEqual([]);
    expect(remote.title).toBe("Fixed title");
    expect(remote.body).toContain("On save");
  });

  it("sends each added tag with the edit that added it", async () => {
    await Promise.all([
      save({ title: "Crash on save" }),
      save({ tags: ["ui"] }),
    ]);

    expect(labelRequests).toEqual([["ui"]]);
  });

  it("reports what syncing again changed, and that labels were not sent", async () => {
    await issueService.updateIssue(id, {
      title: "Crash on save",
      tags: ["ui"],
    });

    const changed = await trackerSyncService.syncToGitHub(id, github);
    const unchanged = await trackerSyncService.syncToGitHub(id, github);
    remote.body = "Rewritten by a developer";
    const kept = await trackerSyncService.syncToGitHub(id, github);

    expect(changed.message).toBe(
      "GitHub title updated. Labels were not re-synced"
    );
    expect(unchanged.message).toBe(
      "No changes made to the GitHub issue. Labels were not re-synced"
    );
    expect(kept.message).toBe(
      "GitHub description left unchanged, as it may have been edited there. Labels were not re-synced"
    );
    expect(labelRequests).toEqual([]);
  });
});
