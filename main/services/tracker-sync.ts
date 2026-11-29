import { issueService, type Snap } from "./issues";
import {
  connectorService,
  keptNotice,
  notUploadedNotice,
  unconfirmedNotice,
  type PreviousSnapText,
  type TrackerUpdate,
} from "./connectors";
import type { Connector } from "../../renderer/types";

function syncMessage(
  name: "GitHub" | "Zoho",
  record: "issue" | "bug",
  {
    isUpdate,
    updated,
    kept,
    unconfirmed,
  }: TrackerUpdate & { isUpdate: boolean }
): string {
  const sentences: string[] = [];
  if (!isUpdate) sentences.push(`${name} ${record} created successfully`);
  if (updated.length > 0) {
    sentences.push(`${name} ${updated.join(" and ")} updated`);
  }
  if (kept.length > 0) sentences.push(keptNotice(name, kept));
  if (unconfirmed.length > 0) {
    sentences.push(unconfirmedNotice(name, unconfirmed));
  }
  if (sentences.length === 0) {
    sentences.push(`No changes made to the ${name} ${record}`);
  }
  if (isUpdate && name === "GitHub") {
    sentences.push("Labels were not re-synced");
  }
  return sentences.join(". ");
}

/** True when an edit touches text that trackers mirror; an emptied field counts. */
export function editsSharedText(updates: Partial<Snap>): boolean {
  return (
    updates.title !== undefined ||
    updates.description !== undefined ||
    updates.tags !== undefined
  );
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

  pushEdit(previous: PreviousSnapText, edited: Snap): Promise<string[]> {
    return this.inOrder(edited.id, async () => {
      const snap = issueService.getIssueById(edited.id);
      if (!snap?.syncedTo?.length) return [];

      const { updates, warnings } = await connectorService.pushEditToTrackers(
        { ...snap, tags: edited.tags },
        previous
      );
      for (const { platform, fingerprint } of updates) {
        await issueService.recordTrackerFingerprint(
          edited.id,
          platform,
          fingerprint
        );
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
      });

      const sentences = [syncMessage("GitHub", "issue", result)];
      const notUploaded = result.notUploaded ?? [];
      if (result.isUpdate && notUploaded.length > 0) {
        sentences.push(notUploadedNotice("GitHub", notUploaded));
      } else {
        sentences.push(
          ...notUploaded.map(
            (file) => `Screenshot not added to the GitHub issue: ${file}`
          )
        );
      }
      const message = sentences.join(". ");
      return { ...result, message };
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

      const message = [
        syncMessage("Zoho", "bug", result),
        ...result.notAttached.map(
          (reason) => `Screenshot not attached to the Zoho bug: ${reason}`
        ),
      ].join(". ");
      return { ...result, message };
    });
  }
}

export const trackerSyncService = new TrackerSyncService();
