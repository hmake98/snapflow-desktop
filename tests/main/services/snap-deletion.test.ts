import { beforeEach, describe, expect, it, vi } from "vitest";
import { snapDeletionService } from "../../../main/services/snap-deletion";

const issues = vi.hoisted(() => ({
  getIssueById: vi.fn(),
  deleteIssue: vi.fn(),
}));
const connectors = vi.hoisted(() => ({
  removeFromTrackers: vi.fn(),
  closeGitHubIssue: vi.fn(),
  deleteZohoBug: vi.fn(),
}));

const analyses = vi.hoisted(() => ({ removeForSnap: vi.fn() }));
const runs = vi.hoisted(() => ({ stop: vi.fn() }));

vi.mock("../../../main/services/agents/analysis-service", () => ({
  analysisService: runs,
}));

vi.mock("../../../main/services/agents/analysis-store", () => ({
  analysisStore: analyses,
}));
vi.mock("../../../main/services/issues", () => ({ issueService: issues }));
vi.mock("../../../main/services/connectors", () => ({
  connectorService: connectors,
}));

describe("deleting a synced snap", () => {
  beforeEach(() => vi.resetAllMocks());

  it("deletes it in SnapFlow only and returns the tracker links", async () => {
    const syncedTo = [
      { platform: "github", externalId: "7" },
      { platform: "zoho", externalId: "9" },
    ];
    issues.getIssueById.mockReturnValue({ id: "SF-1", syncedTo });

    const result = await snapDeletionService.deleteSnap("SF-1");

    expect(issues.deleteIssue).toHaveBeenCalledWith("SF-1");
    expect(analyses.removeForSnap).toHaveBeenCalledWith("SF-1");
    expect(runs.stop).toHaveBeenCalledWith("SF-1");
    for (const trackerWrite of Object.values(connectors)) {
      expect(trackerWrite).not.toHaveBeenCalled();
    }
    expect(result).toEqual({ trackerLinks: syncedTo, warnings: [] });
  });
});
