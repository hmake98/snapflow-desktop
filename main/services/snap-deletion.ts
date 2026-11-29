import { issueService } from "./issues";
import type { TrackerLink } from "./connectors";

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

    return { trackerLinks: snap.syncedTo ?? [], warnings: [] };
  }
}

export const snapDeletionService = new SnapDeletionService();
