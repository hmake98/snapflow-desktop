import { issueService } from "./issues";
import { syncService } from "./sync";
import type { TrackerLink } from "./connectors";

export class SnapDeletionService {
  /**
   * Delete a snap from SnapFlow only. Its tracker records are not edited or
   * removed, and are returned so removing them can be confirmed separately.
   * The warnings describe anything that could not be removed from the cloud.
   */
  async deleteSnap(
    userId: string,
    snapId: string
  ): Promise<{ trackerLinks: TrackerLink[]; warnings: string[] }> {
    const snap = issueService.getIssueById(snapId);
    if (!snap) {
      throw new Error("Issue not found");
    }

    // Delete locally first, so a sync that is uploading this snap sees it is
    // gone and removes what it uploaded.
    await issueService.deleteIssue(snapId);
    const warnings = await syncService.deleteFromCloud(userId, snap);

    return { trackerLinks: snap.syncedTo ?? [], warnings };
  }
}

export const snapDeletionService = new SnapDeletionService();
