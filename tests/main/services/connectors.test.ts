import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectorService } from "../../../main/services/connectors";
import type { Connector } from "../../../renderer/types";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const zoho = vi.hoisted(() => ({
  setAccountsServer: vi.fn(),
  createBug: vi.fn(),
  getBug: vi.fn(),
  updateBug: vi.fn(),
  deleteBug: vi.fn(),
  refreshAccessToken: vi.fn(),
}));

vi.mock("axios", () => ({ default: http }));
vi.mock("../../../main/services/zoho", () => ({ zohoService: zoho }));
vi.mock("../../../main/utils/supabase", () => ({ getSupabase: vi.fn() }));

const github = {
  id: "gh",
  type: "github",
  enabled: true,
  config: { owner: "acme", repo: "app", accessToken: "token" },
} as unknown as Connector;

const zohoConnector = {
  id: "zo",
  type: "zoho",
  enabled: true,
  config: { portalId: "p", projectId: "j", accessToken: "token" },
} as unknown as Connector;

const snap = {
  title: "Crash",
  description: "It crashes",
  filePath: "",
  cloudFileUrl: "https://example.com/shot.png",
  tags: ["bug"],
};

/** A GitHub issue that remembers what is written to it */
function fakeGitHubIssue() {
  const issue = { title: "", body: "", labels: [] as string[] };
  http.post.mockImplementation(async (url: string, data: any) => {
    if (url.endsWith("/labels")) {
      issue.labels.push(...data.labels);
      return { data: [] };
    }
    Object.assign(issue, JSON.parse(JSON.stringify(data)));
    return { data: { ...issue, number: 7, html_url: "acme/app/issues/7" } };
  });
  http.patch.mockImplementation(async (_url: string, data: any) => {
    Object.assign(issue, data);
    return { data: { ...issue } };
  });
  http.get.mockImplementation(async () => ({ data: { ...issue } }));
  http.delete.mockImplementation(async (url: string) => {
    const label = decodeURIComponent(url.split("/").pop());
    issue.labels = issue.labels.filter((l) => l !== label);
    return { data: [] };
  });
  return issue;
}

async function syncedSnap(service: ConnectorService) {
  const result = await service.syncToGitHub(github, snap);
  return {
    ...snap,
    syncedTo: [
      {
        platform: "github",
        externalId: "7",
        url: result.url,
        connectorId: "gh",
        fingerprint: result.fingerprint,
      },
    ],
  };
}

describe("editing a snap linked to GitHub", () => {
  let service: ConnectorService;

  beforeEach(() => {
    vi.resetAllMocks();
    service = new ConnectorService();
    vi.spyOn(service, "getConnectorById").mockResolvedValue(github);
  });

  it("updates text that nobody changed on GitHub", async () => {
    const remote = fakeGitHubIssue();
    const previous = await syncedSnap(service);

    const result = await service.pushEditToTrackers(
      { ...previous, title: "Crash on save", description: "On save" },
      previous
    );

    expect(remote.title).toBe("Crash on save");
    expect(remote.body).toContain("On save");
    expect(result.warnings).toEqual([]);
  });

  it("keeps the title, description and labels developers changed", async () => {
    const remote = fakeGitHubIssue();
    const previous = await syncedSnap(service);
    remote.title = "Triaged: crash";
    remote.body += "\n\nRoot cause found";
    remote.labels.push("priority");

    const result = await service.pushEditToTrackers(
      {
        ...previous,
        title: "Crash on save",
        description: "On save",
        tags: ["ui"],
      },
      previous
    );

    expect(remote.title).toBe("Triaged: crash");
    expect(remote.body).toContain("Root cause found");
    expect(remote.labels).toEqual(["bug", "priority", "ui"]);
    expect(result.warnings).toHaveLength(1);
  });

  it("adds only the tags added in that edit", async () => {
    const remote = fakeGitHubIssue();
    const linked = await syncedSnap(service);
    const previous = { ...linked, tags: ["bug", "ui"] };
    remote.labels = ["priority"];
    http.patch.mockClear();

    await service.pushEditToTrackers(
      { ...previous, tags: ["bug", "ui", "crash"] },
      previous
    );

    expect(http.patch).not.toHaveBeenCalled();
    expect(remote.labels).toEqual(["priority", "crash"]);
  });

  it("does not remove a label GitHub had before the tag was added", async () => {
    const remote = fakeGitHubIssue();
    const linked = await syncedSnap(service);
    remote.labels.push("priority");
    const tagged = { ...linked, tags: ["bug", "priority"] };

    await service.pushEditToTrackers(tagged, linked);
    await service.pushEditToTrackers(linked, tagged);

    expect(remote.labels).toContain("priority");
  });

  it("leaves labels alone when the text is edited", async () => {
    const remote = fakeGitHubIssue();
    const linked = await syncedSnap(service);
    remote.labels = ["priority"];

    await service.pushEditToTrackers(
      { ...linked, title: "Crash on save", description: "On save" },
      linked
    );

    expect(remote.labels).toEqual(["priority"]);
  });

  it("leaves the description of an older link, whose last write is unknown", async () => {
    const remote = fakeGitHubIssue();
    const previous = await syncedSnap(service);
    delete previous.syncedTo[0].fingerprint;
    const body = remote.body;

    await service.pushEditToTrackers(
      { ...previous, title: "Crash on save", description: "On save" },
      previous
    );

    expect(remote.title).toBe("Crash on save");
    expect(remote.body).toBe(body);
  });

  it("adds and removes no labels when synced again", async () => {
    const remote = fakeGitHubIssue();
    const linked = await syncedSnap(service);
    remote.labels = ["priority"];

    await service.syncToGitHub(github, { ...linked, tags: ["ui"] });

    expect(remote.labels).toEqual(["priority"]);
  });

  it("does not replace edits when synced again", async () => {
    const remote = fakeGitHubIssue();
    const linked = await syncedSnap(service);
    remote.body = "Rewritten by a developer";

    await service.syncToGitHub(github, linked);

    expect(remote.body).toBe("Rewritten by a developer");
  });
});

describe("a snap linked to Zoho", () => {
  let service: ConnectorService;
  let remote: { title: string; description: string };
  let linked: any;

  beforeEach(async () => {
    vi.resetAllMocks();
    service = new ConnectorService();
    vi.spyOn(service, "getConnectorById").mockResolvedValue(zohoConnector);
    zoho.createBug.mockImplementation(async (_t, _p, _j, bug) => {
      remote = { ...bug };
      return { bugId: "9", url: "bug/9" };
    });
    zoho.getBug.mockImplementation(async () => ({ ...remote }));
    zoho.updateBug.mockImplementation(async (_t, _p, _j, _b, updates) => {
      Object.assign(remote, updates);
    });
    const result = await service.syncToZoho(zohoConnector, snap);
    linked = {
      ...snap,
      syncedTo: [
        {
          platform: "zoho",
          externalId: "9",
          connectorId: "zo",
          fingerprint: result.fingerprint,
        },
      ],
    };
  });

  it("sends local changes when synced again, keeping the screenshot", async () => {
    await service.syncToZoho(zohoConnector, {
      ...linked,
      description: "On save",
    });

    expect(remote.description).toContain("On save");
    expect(remote.description).toContain(snap.cloudFileUrl);
    expect(zoho.createBug).toHaveBeenCalledTimes(1);
  });

  it("keeps what developers changed", async () => {
    remote = { title: "Triaged", description: "Developer notes" };

    await service.pushEditToTrackers(
      { ...linked, title: "Crash on save", description: "On save" },
      linked
    );

    expect(remote).toEqual({
      title: "Triaged",
      description: "Developer notes",
    });
    expect(zoho.updateBug).not.toHaveBeenCalled();
  });

  describe("with an expired token", () => {
    let connector: Connector;

    beforeEach(() => {
      connector = {
        ...zohoConnector,
        config: { ...zohoConnector.config, refreshToken: "refresh" },
      } as unknown as Connector;
      vi.spyOn(service, "updateConnector").mockResolvedValue(connector);
      zoho.refreshAccessToken.mockResolvedValue("fresh");
      zoho.deleteBug.mockRejectedValueOnce(
        new Error("expired", { cause: { response: { status: 401 } } })
      );
    });

    it("refreshes it and retries", async () => {
      await service.deleteZohoBug(connector, "9");

      expect(zoho.deleteBug).toHaveBeenLastCalledWith("fresh", "p", "j", "9");
    });

    it("retries even when the new token cannot be saved", async () => {
      vi.mocked(service.updateConnector).mockRejectedValue(
        new Error("Failed to update connector")
      );

      await service.deleteZohoBug(connector, "9");

      expect(zoho.deleteBug).toHaveBeenLastCalledWith("fresh", "p", "j", "9");
    });

    it("reports why the retry failed", async () => {
      zoho.deleteBug.mockRejectedValueOnce(new Error("Bug not found"));

      await expect(service.deleteZohoBug(connector, "9")).rejects.toThrow(
        "Bug not found"
      );
    });

    it("asks to reconnect when it cannot be refreshed", async () => {
      zoho.refreshAccessToken.mockRejectedValue(new Error("revoked"));

      await expect(service.deleteZohoBug(connector, "9")).rejects.toThrow(
        "Please reconnect in Settings"
      );
    });
  });
});
