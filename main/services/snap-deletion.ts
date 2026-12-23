import { issueService } from "./issues";
import type { TrackerLink } from "./connectors";
import { analysisService } from "./agents/analysis-service";
import { analysisStore } from "./agents/analysis-store";

export class SnapDeletionService {
  /**
   * Delete a snap from SnapFlow only. Its tracker records are not edited or
   * removed, and are returned so removing them can be confirmed separately.
   */
  async deleteSnap(
    snapId: string
  ): Promise<{ trackerLinks: TrackerLink[]; warnings: string[] }> {
    const snap = issueService.getIssueById(snapId);
    if (!snap) {
      throw new Error("Issue not found");
    }

    await issueService.deleteIssue(snapId);
    analysisService.stop(snapId);
    analysisStore.removeForSnap(snapId);

    return { trackerLinks: snap.syncedTo ?? [], warnings: [] };
  }
}

export const snapDeletionService = new SnapDeletionService();
