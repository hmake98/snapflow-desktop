import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectorService } from "../../../main/services/connectors";
import { issueService } from "../../../main/services/issues";
import {
  editsSharedText,
  trackerSyncService,
} from "../../../main/services/tracker-sync";
import type { Connector } from "../../../renderer/types";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

const zoho = vi.hoisted(() => ({
  createBug: vi.fn(),
  getBug: vi.fn(),
  updateBug: vi.fn(),
  attachFile: vi.fn(),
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
  storageManager: {
    saveMetadata: vi.fn(),
    deleteIssue: vi.fn(),
    isLibraryFile: (file: string) => file.startsWith("/library/"),
  },
}));
vi.mock("../../../main/services/zoho", () => ({ zohoService: zoho }));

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

  it("keeps sending edits after a manual sync", async () => {
    await issueService.updateIssue(id, { description: "On save" });

    await trackerSyncService.syncToGitHub(id, github);
    const warnings = await save({ description: "On every save" });

    expect(warnings).toEqual([]);
    expect(remote.body).toContain("On every save");
  });

  it("reports what syncing again changed, and that labels were not sent", async () => {
    await issueService.updateIssue(id, {
      title: "Crash on save",
      tags: ["ui"],
    });

    const sync = () => trackerSyncService.syncToGitHub(id, github);
    const changed = await sync();
    const unchanged = await sync();
    remote.body = "Rewritten by a developer";
    const kept = await sync();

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

describe("a snap synced to Zoho", () => {
  const connector = {
    id: "zo",
    type: "zoho",
    enabled: true,
    config: { portalId: "p", projectId: "j", accessToken: "token" },
  } as unknown as Connector;
  let id: string;

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.spyOn(connectorService, "getConnectorById").mockResolvedValue(connector);
    zoho.createBug.mockResolvedValue({ bugId: "9", url: "bug/9" });
    const snap = await issueService.createSnap(
      "user",
      "Crash",
      "screenshot",
      "",
      "It crashes"
    );
    id = snap.id;
  });

  it("updates the same bug when synced again", async () => {
    let bug: { title: string; description: string };
    zoho.createBug.mockImplementation(async (_t, _p, _j, created) => {
      bug = { ...created };
      return { bugId: "9", url: "bug/9" };
    });
    zoho.getBug.mockImplementation(async () => ({ ...bug }));
    zoho.updateBug.mockImplementation(async (_t, _p, _j, _b, updates) => {
      Object.assign(bug, updates);
    });
    await trackerSyncService.syncToZoho(id, connector);
    await issueService.updateIssue(id, { title: "Crash on save" });

    const result = await trackerSyncService.syncToZoho(id, connector);

    expect(zoho.createBug).toHaveBeenCalledTimes(1);
    expect(bug.title).toBe("Crash on save");
    expect(result.message).toBe("Zoho title updated");
  });

  it("reports a new bug that cannot be read back", async () => {
    zoho.getBug.mockRejectedValue(new Error("offline"));

    const result = await trackerSyncService.syncToZoho(id, connector);

    expect(result.message).toBe(
      "Zoho bug created successfully. Zoho title and description sent but could not be confirmed, so later updates to those fields may be left unchanged"
    );
  });

  it.each([
    ["edit", "title"],
    ["manual sync", "title and description"],
  ])("reports a %s that cannot be read back", async (path, fields) => {
    const bug = { title: "Crash", description: "It crashes" };
    zoho.getBug.mockResolvedValue(bug);
    await trackerSyncService.syncToZoho(id, connector);
    zoho.getBug
      .mockResolvedValueOnce(bug)
      .mockRejectedValue(new Error("offline"));
    const previous = issueService.getIssueById(id);
    const edited = await issueService.updateIssue(id, {
      title: "Crash on save",
    });

    const message =
      path === "edit"
        ? (await trackerSyncService.pushEdit(previous, edited)).join(". ")
        : (await trackerSyncService.syncToZoho(id, connector)).message;

    expect(zoho.updateBug).toHaveBeenCalled();
    expect(message).toContain(
      `Zoho ${fields} sent but could not be confirmed, so later updates`
    );
    expect(message).not.toContain("updated");
  });
});

describe("a Zoho bug's screenshot", () => {
  const connector = {
    id: "zo",
    type: "zoho",
    enabled: true,
    config: { portalId: "p", projectId: "j", accessToken: "token" },
  } as unknown as Connector;

  beforeEach(() => {
    vi.resetAllMocks();
    zoho.createBug.mockResolvedValue({ bugId: "9", url: "bug/9" });
    zoho.getBug.mockResolvedValue({ title: "Crash", description: "x" });
  });

  async function screenshotSnap(filePath: string) {
    return (
      await issueService.createSnap("user", "Crash", "screenshot", filePath)
    ).id;
  }

  it("is attached to the new bug as a file", async () => {
    const id = await screenshotSnap("/library/shot.png");

    const result = await trackerSyncService.syncToZoho(id, connector);

    expect(zoho.attachFile).toHaveBeenCalledWith(
      "token",
      "p",
      "j",
      "9",
      "/library/shot.png"
    );
    expect(zoho.createBug.mock.calls[0][3].description).not.toContain("<img");
    expect(result.message).toBe("Zoho bug created successfully");
  });

  it("keeps the bug and says so when Zoho will not take it", async () => {
    zoho.attachFile.mockRejectedValue(
      new Error("Failed to attach shot.png: Request failed")
    );
    const id = await screenshotSnap("/library/shot.png");

    const result = await trackerSyncService.syncToZoho(id, connector);

    expect(issueService.getIssueById(id).syncedTo).toEqual([
      expect.objectContaining({ platform: "zoho", externalId: "9" }),
    ]);
    expect(result.message).toBe(
      "Zoho bug created successfully. Screenshot not attached to the Zoho bug: Failed to attach shot.png: Request failed"
    );
  });

  it("sends no file from outside the SnapFlow library", async () => {
    const id = await screenshotSnap("/etc/passwd");

    const result = await trackerSyncService.syncToZoho(id, connector);

    expect(zoho.attachFile).not.toHaveBeenCalled();
    expect(result.message).toContain("passwd is not in the SnapFlow library");
  });
});

describe("editsSharedText", () => {
  it("counts a cleared description or emptied tags as an edit", () => {
    expect(editsSharedText({ description: "" })).toBe(true);
    expect(editsSharedText({ title: "" })).toBe(true);
    expect(editsSharedText({ tags: [] })).toBe(true);
  });

  it("ignores edits to other fields", () => {
    expect(editsSharedText({ syncStatus: "synced" })).toBe(false);
  });
});
