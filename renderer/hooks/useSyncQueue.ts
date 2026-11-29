import { useEffect, useRef, useCallback } from "react";
import { useStore, type QueuedSync } from "../store/useStore";
import { isTrackerSync } from "../utils/tracker-queue";

/**
 * Provides offline-aware sync wrappers and auto-processes the queue when
 * the app comes back online. Mount once in home.tsx.
 */
export function useSyncQueue(
  onQueueItemProcessed: () => void // callback to refresh data after each item
) {
  const isOnline = useStore((s) => s.isOnline);
  const syncQueue = useStore((s) => s.syncQueue);
  const addToSyncQueue = useStore((s) => s.addToSyncQueue);
  const removeFromSyncQueue = useStore((s) => s.removeFromSyncQueue);
  const updateIssue = useStore((s) => s.updateIssue);

  const processingRef = useRef(false);

  const trackerFailed = useCallback(
    (item: QueuedSync, error: string) => {
      useStore.getState().markSyncFailed(item.id, error);
      updateIssue(item.params.issueId, { syncStatus: "failed" });
      window.api.showNotification(
        item.type === "syncIssue" ? "GitHub Sync Failed" : "Zoho Sync Failed",
        error
      );
    },
    [updateIssue]
  );

  const processQueue = useCallback(async () => {
    if (processingRef.current) return;
    const queue = useStore
      .getState()
      .syncQueue.filter((item) => !item.failedAt);
    if (queue.length === 0) return;

    const drained = new Set(queue);
    processingRef.current = true;
    try {
      for (const item of queue) {
        // Stop processing if we went offline again
        if (!useStore.getState().isOnline) break;

        try {
          if (item.type === "syncIssue") {
            const r = await window.api.syncIssue(
              item.params.issueId,
              item.params.connectorId
            );
            if (r.success) {
              removeFromSyncQueue(item.id);
              window.api.showNotification(
                "GitHub Sync",
                r.data?.message || "GitHub sync finished"
              );
              onQueueItemProcessed();
            } else {
              trackerFailed(item, r.error || "Sync failed");
            }
          } else if (item.type === "syncToCloud") {
            const r = await window.api.syncToCloud(
              item.params.userId,
              item.params.workspaceId
            );
            if (r.success) {
              removeFromSyncQueue(item.id);
              onQueueItemProcessed();
            }
          } else if (item.type === "syncIssueToZoho") {
            const r = await window.api.syncIssueToZoho(
              item.params.issueId,
              item.params.connectorId
            );
            if (r.success) {
              removeFromSyncQueue(item.id);
              window.api.showNotification(
                "Zoho Sync",
                r.data?.message || "Zoho sync finished"
              );
              onQueueItemProcessed();
            } else {
              trackerFailed(item, r.error || "Sync failed");
            }
          }
        } catch (error) {
          if (isTrackerSync(item)) {
            trackerFailed(
              item,
              error instanceof Error ? error.message : "Sync failed"
            );
          }
          // A cloud sync stays queued and is retried next time online.
        }
      }
    } finally {
      processingRef.current = false;
    }

    const { syncQueue: latest, isOnline: stillOnline } = useStore.getState();
    const missed = latest.some((item) => !item.failedAt && !drained.has(item));
    if (stillOnline && missed) await processQueue();
  }, [removeFromSyncQueue, onQueueItemProcessed, trackerFailed]);

  /** Try a failed GitHub or Zoho sync again. */
  const retry = useCallback(
    (id: string) => {
      const item = useStore.getState().syncQueue.find((q) => q.id === id);
      if (!item) return;
      useStore.getState().retrySync(id);
      updateIssue(item.params.issueId, { syncStatus: "syncing" });
      if (useStore.getState().isOnline) processQueue();
    },
    [processQueue, updateIssue]
  );

  /** Record a GitHub or Zoho sync that failed outside the queue. */
  const recordFailure = useCallback(
    (
      type: "syncIssue" | "syncIssueToZoho",
      issueId: string,
      connectorId: string,
      error: string
    ) => {
      const store = useStore.getState();
      const known = store.syncQueue.find(
        (q) =>
          q.type === type &&
          q.params.issueId === issueId &&
          q.params.connectorId === connectorId
      );
      if (known) {
        store.markSyncFailed(known.id, error);
        return;
      }
      store.addToSyncQueue({ type, params: { issueId, connectorId } });
      const added = useStore.getState().syncQueue.at(-1);
      if (added) store.markSyncFailed(added.id, error);
    },
    []
  );

  /** Queue a GitHub or Zoho sync once, replacing an earlier failed try. */
  const queueTrackerSync = useCallback(
    (
      type: "syncIssue" | "syncIssueToZoho",
      issueId: string,
      connectorId: string
    ) => {
      const store = useStore.getState();
      const known = store.syncQueue.find(
        (q) =>
          q.type === type &&
          q.params.issueId === issueId &&
          q.params.connectorId === connectorId
      );
      if (known) store.retrySync(known.id);
      else addToSyncQueue({ type, params: { issueId, connectorId } });
    },
    [addToSyncQueue]
  );

  // Process queue when coming back online
  useEffect(() => {
    if (isOnline && syncQueue.length > 0) {
      processQueue();
    }
  }, [isOnline, syncQueue.length, processQueue]);

  /**
   * Offline-aware sync for a single issue to a connector (GitHub).
   * Returns true if synced immediately, false if queued.
   */
  const syncIssue = useCallback(
    async (issueId: string, connectorId: string): Promise<boolean> => {
      if (!isOnline) {
        updateIssue(issueId, { syncStatus: "syncing" });
        queueTrackerSync("syncIssue", issueId, connectorId);
        window.api.showNotification(
          "Queued",
          "You are offline. Sync will run when you reconnect."
        );
        return false;
      }
      return true; // caller handles the actual API call when online
    },
    [isOnline, queueTrackerSync, updateIssue]
  );

  /**
   * Offline-aware sync to cloud.
   * Returns true if should proceed online, false if queued.
   */
  const syncToCloud = useCallback(
    async (userId: string, workspaceId: string): Promise<boolean> => {
      if (!isOnline) {
        addToSyncQueue({
          type: "syncToCloud",
          params: { userId, workspaceId },
        });
        window.api.showNotification(
          "Queued",
          "You are offline. Cloud sync will run when you reconnect."
        );
        return false;
      }
      return true;
    },
    [isOnline, addToSyncQueue]
  );

  /**
   * Offline-aware Zoho sync.
   * Returns true if should proceed online, false if queued.
   */
  const syncIssueToZoho = useCallback(
    async (issueId: string, connectorId: string): Promise<boolean> => {
      if (!isOnline) {
        updateIssue(issueId, { syncStatus: "syncing" });
        queueTrackerSync("syncIssueToZoho", issueId, connectorId);
        window.api.showNotification(
          "Queued",
          "You are offline. Zoho sync will run when you reconnect."
        );
        return false;
      }
      return true;
    },
    [isOnline, queueTrackerSync, updateIssue]
  );

  const failedSyncs = syncQueue.filter((item) => item.failedAt);

  /** Clear a recorded failure once the same sync has succeeded. */
  const recordSuccess = useCallback(
    (
      type: "syncIssue" | "syncIssueToZoho",
      issueId: string,
      connectorId: string
    ) => {
      for (const q of useStore.getState().syncQueue) {
        if (
          q.failedAt &&
          q.type === type &&
          q.params.issueId === issueId &&
          q.params.connectorId === connectorId
        ) {
          removeFromSyncQueue(q.id);
        }
      }
    },
    [removeFromSyncQueue]
  );

  /** Drop a failed sync without trying it again. */
  const dismiss = useCallback(
    (id: string) => removeFromSyncQueue(id),
    [removeFromSyncQueue]
  );

  return {
    syncIssue,
    syncToCloud,
    syncIssueToZoho,
    failedSyncs,
    retry,
    dismiss,
    recordFailure,
    recordSuccess,
  };
}
