import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConnectorService,
  withoutSecrets,
} from "../../../main/services/connectors";
import {
  createLocalStores,
  LocalConnectorSecrets,
  mapKeyValue,
  type KeyValue,
} from "../../../main/data/local-stores";
import { clearTrackerCredentials } from "../../../main/data/tracker-apps";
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
  attachFile: vi.fn(),
}));

const secureStorage = vi.hoisted(() => ({ available: true }));

vi.mock("../../../main/utils/secret-box", () => ({
  encryptSecret: vi.fn(),
  decryptSecret: vi.fn(),
  isSecureStorageAvailable: () => secureStorage.available,
  SECURE_STORAGE_UNAVAILABLE: "secure storage unavailable",
}));
vi.mock("axios", () => ({ default: http }));
vi.mock("../../../main/services/zoho", () => ({ zohoService: zoho }));
vi.mock("../../../main/utils/storage", () => ({
  storageManager: {
    isLibraryFile: (file: string) => file.startsWith("/library/"),
  },
}));
vi.mock("fs/promises", () => ({
  default: { readFile: async (file: string) => Buffer.from(file) },
}));

/** A service with its records and tokens kept in memory. */
function localService(secretKv: KeyValue = mapKeyValue()) {
  const stores = createLocalStores(mapKeyValue());
  const secrets = new LocalConnectorSecrets(
    secretKv,
    (text) => `enc:${text}`,
    (text) => text.slice(4)
  );
  return new ConnectorService(
    () => stores,
    () => secrets
  );
}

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
    service = localService();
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
    service = localService();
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

  it("sends local changes when synced again", async () => {
    await service.syncToZoho(zohoConnector, {
      ...linked,
      description: "On save",
    });

    expect(remote.description).toContain("On save");
    expect(zoho.createBug).toHaveBeenCalledTimes(1);
    expect(zoho.attachFile).not.toHaveBeenCalled();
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

describe("connectors kept on this computer", () => {
  const github = {
    name: "GitHub (acme/app)",
    type: "github" as const,
    enabled: true,
    config: { owner: "acme", repo: "app", accessToken: "gho_secret" },
  };

  beforeEach(() => vi.resetAllMocks());

  it("stores the token encrypted and apart from the connector record", async () => {
    const secretKv = mapKeyValue();
    const service = localService(secretKv);

    const added = await service.addConnector("me", "ws", github);

    expect(String(secretKv.get(added.id))).toBe(
      'enc:{"accessToken":"gho_secret"}'
    );
    expect((await service.getConnectorById(added.id))?.config).toEqual({
      owner: "acme",
      repo: "app",
      accessToken: "gho_secret",
    });
    expect(withoutSecrets(added).config).toEqual({
      owner: "acme",
      repo: "app",
    });
  });

  it("lists only the workspace's connectors", async () => {
    const service = localService();
    await service.addConnector("me", "ws", github);
    await service.addConnector("me", "other", github);

    expect(await service.getConnectors("ws")).toHaveLength(1);
  });

  it("allows one connector of each type per workspace", async () => {
    const service = localService();
    await service.addConnector("me", "ws", github);

    await expect(service.addConnector("me", "ws", github)).rejects.toThrow(
      "Only 1 github connector allowed per workspace"
    );
  });

  it("can add a tracker again after it was removed", async () => {
    const service = localService();
    const first = await service.addConnector("me", "ws", github);
    await service.deleteConnector(first.id);

    await expect(
      service.addConnector("me", "ws", github)
    ).resolves.toBeTruthy();
  });

  it("keeps a refreshed Zoho token with the other tokens", async () => {
    const service = localService();
    const added = await service.addConnector("me", "ws", {
      name: "Zoho",
      type: "zoho",
      enabled: true,
      config: {
        portalId: "p",
        projectId: "j",
        accessToken: "old",
        refreshToken: "refresh",
      },
    });

    await service.updateConnector(added.id, {
      config: { ...added.config, accessToken: "fresh" },
    });

    expect((await service.getConnectorById(added.id))?.config).toMatchObject({
      accessToken: "fresh",
      refreshToken: "refresh",
    });
  });

  it("removes the tokens with the connector and its workspace", async () => {
    const secretKv = mapKeyValue();
    const service = localService(secretKv);
    const added = await service.addConnector("me", "ws", github);

    await service.deleteWorkspaceConnectors("ws");

    expect(await service.getConnectorById(added.id)).toBeNull();
    expect(secretKv.get(added.id)).toBeUndefined();
  });

  describe("when Zoho issues a new access token", () => {
    const zohoAccount = {
      name: "Zoho",
      type: "zoho" as const,
      enabled: true,
      config: {
        portalId: "p",
        projectId: "j",
        accessToken: "fake-old",
        refreshToken: "fake-refresh",
      },
    };

    beforeEach(() =>
      zoho.deleteBug.mockRejectedValueOnce(
        new Error("expired", { cause: { response: { status: 401 } } })
      )
    );

    it("saves it encrypted", async () => {
      const secretKv = mapKeyValue();
      const service = localService(secretKv);
      const added = await service.addConnector("me", "ws", zohoAccount);
      zoho.refreshAccessToken.mockResolvedValue("fake-fresh");

      await service.deleteZohoBug(added, "9");

      expect(secretKv.get(added.id)).toMatch(/^enc:.*fake-fresh/);
    });

    it("does not save it after the user signed out", async () => {
      const secretKv = mapKeyValue();
      const service = localService(secretKv);
      const added = await service.addConnector("me", "ws", zohoAccount);
      zoho.refreshAccessToken.mockImplementation(async () => {
        clearTrackerCredentials(secretKv);
        return "fake-fresh";
      });

      await service.deleteZohoBug(added, "9");

      expect(secretKv.keys()).toEqual([]);
    });
  });

  it("asks to sign in again once its tokens are gone, and keeps its ID", async () => {
    const secretKv = mapKeyValue();
    const service = localService(secretKv);
    const added = await service.addConnector("me", "ws", github);
    clearTrackerCredentials(secretKv);

    const signedOut = (await service.getConnectorById(added.id))!;
    expect(withoutSecrets(signedOut).needsSignIn).toBe(true);
    await expect(service.closeGitHubIssue(signedOut, 1)).rejects.toThrow(
      "Sign in to GitHub again"
    );
    secureStorage.available = false;
    await expect(service.closeGitHubIssue(signedOut, 1)).rejects.toThrow(
      "secure storage unavailable"
    );
    secureStorage.available = true;
    await expect(
      service.addConnector("me", "ws", {
        ...github,
        config: { owner: "acme", repo: "other", accessToken: "fake-new" },
      })
    ).rejects.toThrow("Choose the same repository");

    const restored = await service.addConnector("me", "ws", github);
    expect(restored.id).toBe(added.id);
    expect(withoutSecrets(restored).needsSignIn).toBe(false);
  });

  it("asks for the same Zoho project while its connector is signed out", async () => {
    const secretKv = mapKeyValue();
    const service = localService(secretKv);
    await service.addConnector("me", "ws", { ...zohoConnector, name: "Zoho" });
    clearTrackerCredentials(secretKv);

    await expect(
      service.addConnector("me", "ws", {
        ...zohoConnector,
        config: { portalId: "p", projectId: "k", accessToken: "fake-new" },
      })
    ).rejects.toThrow("Choose the same project");
  });

  describe("with a disabled connector signed out", () => {
    const otherRepo = {
      ...github,
      name: "Other",
      config: { owner: "acme", repo: "other", accessToken: "fake-new" },
    };

    async function disabledAndSignedOut() {
      const secretKv = mapKeyValue();
      const service = localService(secretKv);
      const added = await service.addConnector("me", "ws", {
        ...github,
        name: "First",
      });
      await service.updateConnector(added.id, { enabled: false });
      return { secretKv, service, added };
    }

    it("restores it even when a newer one is signed out too", async () => {
      const { secretKv, service, added } = await disabledAndSignedOut();
      await new Promise((resolve) => setTimeout(resolve, 5));
      await service.addConnector("me", "ws", otherRepo);
      clearTrackerCredentials(secretKv);

      const restored = await service.addConnector("me", "ws", github);

      expect(restored.id).toBe(added.id);
      expect(withoutSecrets(restored).needsSignIn).toBe(false);
    });

    it.each([
      ["GitHub repository", github, otherRepo],
      [
        "Zoho project",
        { ...zohoConnector, name: "First" },
        {
          ...zohoConnector,
          name: "Other",
          config: { portalId: "p", projectId: "k", accessToken: "fake-new" },
        },
      ],
    ])(
      "restores a disabled %s beside a signed-in one",
      async (_, first, second) => {
        const secretKv = mapKeyValue();
        const service = localService(secretKv);
        const added = await service.addConnector("me", "ws", {
          ...first,
          name: "First",
        });
        await service.updateConnector(added.id, { enabled: false });
        clearTrackerCredentials(secretKv);
        await service.addConnector("me", "ws", second);

        const restored = await service.addConnector("me", "ws", first);

        expect(restored.id).toBe(added.id);
        expect(withoutSecrets(restored).needsSignIn).toBe(false);
      }
    );

    it("lets a different repository be added", async () => {
      const { secretKv, service, added } = await disabledAndSignedOut();
      clearTrackerCredentials(secretKv);

      const other = await service.addConnector("me", "ws", otherRepo);

      expect(other.id).not.toBe(added.id);
    });
  });
});

describe("a session snap sent to GitHub", () => {
  it("commits each screenshot to the repository and links it", async () => {
    vi.resetAllMocks();
    const service = localService();
    fakeGitHubIssue();
    http.get.mockRejectedValue(new Error("404"));
    http.put.mockImplementation(async (url: string) => ({
      data: {
        content: { download_url: `https://raw/${url.split("/").pop()}` },
      },
    }));

    await service.syncToGitHub(github, {
      title: "Login flow",
      filePath: "/library/one.png",
      sessionData: {
        duration: 3000,
        screenshotCount: 2,
        eventCount: 4,
        screenshotPaths: ["/library/one.png", "/library/two.png"],
      },
    });

    expect(http.put.mock.calls.map(([url]) => url.split("/").pop())).toEqual([
      "issue-7-one.png",
      "issue-7-two.png",
    ]);
    const body = http.patch.mock.calls.at(-1)[1].body;
    expect(body).toContain("![Screenshot 1](https://raw/issue-7-one.png)");
    expect(body).toContain("![Screenshot 2](https://raw/issue-7-two.png)");
  });

  it("reports a screenshot GitHub would not take instead of inlining it", async () => {
    vi.resetAllMocks();
    const service = localService();
    fakeGitHubIssue();
    http.get.mockRejectedValue(new Error("404"));
    http.put.mockImplementation(async (url: string) => {
      if (url.endsWith("issue-7-two.png")) {
        throw Object.assign(new Error("403"), { response: { status: 403 } });
      }
      return {
        data: {
          content: { download_url: `https://raw/${url.split("/").pop()}` },
        },
      };
    });

    const result = await service.syncToGitHub(github, {
      title: "Login flow",
      filePath: "/library/one.png",
      sessionData: {
        duration: 3000,
        screenshotCount: 2,
        eventCount: 4,
        screenshotPaths: ["/library/one.png", "/library/two.png"],
      },
    });

    expect(result.notUploaded).toEqual(["two.png"]);
    const body = http.patch.mock.calls.at(-1)[1].body;
    expect(body).toContain("![Screenshot 1](https://raw/issue-7-one.png)");
    expect(body).not.toContain("data:");
  });

  async function editDescription(
    service: ConnectorService,
    sent: Parameters<ConnectorService["syncToGitHub"]>[1],
    first: Awaited<ReturnType<ConnectorService["syncToGitHub"]>>
  ) {
    return service.syncToGitHub(github, {
      ...sent,
      description: "Edited text",
      syncedTo: [
        {
          platform: "github",
          externalId: "7",
          url: first.url,
          connectorId: "gh",
          fingerprint: first.fingerprint,
        },
      ],
    } as any);
  }

  it("still sends an edit when a screenshot is outside the library", async () => {
    vi.resetAllMocks();
    const service = localService();
    const issue = fakeGitHubIssue();
    const sent = { title: "Crash", filePath: "/outside/shot.png" };
    const first = await service.syncToGitHub(github, sent);

    const edited = await editDescription(service, sent, first);

    expect(http.put).not.toHaveBeenCalled();
    expect(issue.body).toContain("Edited text");
    expect(edited.updated).toEqual(["description"]);
    expect(edited.notUploaded).toEqual(["shot.png"]);
  });

  it("keeps the existing image link when a re-upload fails", async () => {
    vi.resetAllMocks();
    const service = localService();
    const issue = fakeGitHubIssue();
    const link =
      "https://raw.example/acme/app/main/.snapflow-screenshots/issue-7-shot.png";
    http.put.mockResolvedValueOnce({
      data: { content: { download_url: link } },
    });
    const sent = { title: "Crash", filePath: "/library/shot.png" };
    const first = await service.syncToGitHub(github, sent);
    http.put.mockRejectedValue(new Error("rate limited"));

    const edited = await editDescription(service, sent, first);

    expect(issue.body).toContain("Edited text");
    expect(issue.body).toContain(`![Screenshot](${link})`);
    expect(edited.notUploaded).toEqual(["shot.png"]);
  });

  it("keeps a private repository's image link when a re-upload fails", async () => {
    vi.resetAllMocks();
    const service = localService();
    const issue = fakeGitHubIssue();
    const link =
      "https://raw.githubusercontent.com/acme/app/main/.snapflow-screenshots/issue-7-my%20shot.png?token=ABC123";
    http.put.mockResolvedValueOnce({
      data: { content: { download_url: link } },
    });
    const sent = { title: "Crash", filePath: "/library/my shot.png" };
    const first = await service.syncToGitHub(github, sent);
    http.put.mockRejectedValue(new Error("rate limited"));

    const edited = await editDescription(service, sent, first);

    expect(issue.body).toContain("Edited text");
    expect(issue.body).toContain(`![Screenshot](${link})`);
    expect(edited.notUploaded).toEqual(["my shot.png"]);
  });
});
