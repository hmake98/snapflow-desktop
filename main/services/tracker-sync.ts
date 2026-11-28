import { issueService } from "./issues";
import {
  connectorService,
  keptNotice,
  type PreviousSnapText,
  type TrackerUpdate,
} from "./connectors";
import type { Connector } from "../../renderer/types";

function syncMessage(
  name: "GitHub" | "Zoho",
  record: "issue" | "bug",
  { isUpdate, updated, kept }: TrackerUpdate & { isUpdate: boolean }
): string {
  if (!isUpdate) return `${name} ${record} created successfully`;

  const sentences: string[] = [];
  if (updated.length > 0) {
    sentences.push(`${name} ${updated.join(", ")} updated`);
  }
  if (kept.length > 0) sentences.push(keptNotice(name, kept));
  return sentences.join(". ") || `No changes made to the ${name} ${record}`;
}

export class TrackerSyncService {
  private queues = new Map<string, Promise<unknown>>();

  private inOrder<T>(snapId: string, write: () => Promise<T>): Promise<T> {
    const result = (this.queues.get(snapId) ?? Promise.resolve()).then(write);
    this.queues.set(
      snapId,
      result.catch(() => undefined)
    );
    return result;
  }

  pushEdit(snapId: string, previous: PreviousSnapText): Promise<string[]> {
    return this.inOrder(snapId, async () => {
      const snap = issueService.getIssueById(snapId);
      if (!snap?.syncedTo?.length) return [];

      const { updates, warnings } = await connectorService.pushEditToTrackers(
        snap,
        previous
      );
      for (const update of updates) {
        await issueService.recordTrackerWrite(snapId, update.platform, update);
      }
      return warnings;
    });
  }

  syncToGitHub(snapId: string, connector: Connector) {
    return this.inOrder(snapId, async () => {
      const snap = issueService.getIssueById(snapId);
      if (!snap) throw new Error("Issue not found");

      const result = await connectorService.syncToGitHub(connector, snap);
      await issueService.updateSyncStatus(snapId, "synced", {
        platform: "github",
        externalId: result.issueNumber.toString(),
        url: result.url,
        connectorId: connector.id,
        fingerprint: result.fingerprint,
        tags: result.tags,
      });

      return { ...result, message: syncMessage("GitHub", "issue", result) };
    });
  }

  syncToZoho(snapId: string, connector: Connector) {
    return this.inOrder(snapId, async () => {
      const snap = issueService.getIssueById(snapId);
      if (!snap) throw new Error("Issue not found");

      const result = await connectorService.syncToZoho(connector, snap);
      await issueService.updateSyncStatus(snapId, "synced", {
        platform: "zoho",
        externalId: result.bugId,
        url: result.url,
        connectorId: connector.id,
        fingerprint: result.fingerprint,
      });

      return { ...result, message: syncMessage("Zoho", "bug", result) };
    });
  }
}

export const trackerSyncService = new TrackerSyncService();
