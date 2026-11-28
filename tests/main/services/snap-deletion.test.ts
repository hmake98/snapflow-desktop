import { beforeEach, describe, expect, it, vi } from "vitest";
import { snapDeletionService } from "../../../main/services/snap-deletion";

const issues = vi.hoisted(() => ({
  getIssueById: vi.fn(),
  deleteIssue: vi.fn(),
}));
const sync = vi.hoisted(() => ({ deleteFromCloud: vi.fn() }));
const connectors = vi.hoisted(() => ({
  removeFromTrackers: vi.fn(),
  closeGitHubIssue: vi.fn(),
  deleteZohoBug: vi.fn(),
}));

vi.mock("../../../main/services/issues", () => ({ issueService: issues }));
vi.mock("../../../main/services/sync", () => ({ syncService: sync }));
vi.mock("../../../main/services/connectors", () => ({
  connectorService: connectors,
}));

describe("deleting a synced snap", () => {
  beforeEach(() => vi.resetAllMocks());

  it("deletes it in SnapFlow only, locally first, and returns the tracker links", async () => {
    const syncedTo = [
      { platform: "github", externalId: "7" },
      { platform: "zoho", externalId: "9" },
    ];
    const snap = { id: "SF-1", syncedTo };
    issues.getIssueById.mockReturnValue(snap);
    sync.deleteFromCloud.mockResolvedValue(["Cloud copies may remain"]);

    const result = await snapDeletionService.deleteSnap("user", "SF-1");

    expect(sync.deleteFromCloud).toHaveBeenCalledWith("user", snap);
    expect(issues.deleteIssue).toHaveBeenCalledWith("SF-1");
    expect(issues.deleteIssue.mock.invocationCallOrder[0]).toBeLessThan(
      sync.deleteFromCloud.mock.invocationCallOrder[0]
    );
    for (const trackerWrite of Object.values(connectors)) {
      expect(trackerWrite).not.toHaveBeenCalled();
    }
    expect(result).toEqual({
      trackerLinks: syncedTo,
      warnings: ["Cloud copies may remain"],
    });
  });
});
