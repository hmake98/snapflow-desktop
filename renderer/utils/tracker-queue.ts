import type { QueuedSync } from "../store/useStore";

const STORAGE_KEY = "snapflow-tracker-sync-queue";

/** GitHub and Zoho filings; cloud sync is not kept across restarts. */
export function isTrackerSync(item: QueuedSync): boolean {
  return item.type === "syncIssue" || item.type === "syncIssueToZoho";
}

function storage(): globalThis.Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isQueuedSync(value: unknown): value is QueuedSync {
  const item = value as QueuedSync;
  return (
    !!item &&
    typeof item.id === "string" &&
    isTrackerSync(item) &&
    typeof item.params?.issueId === "string" &&
    typeof item.params?.connectorId === "string"
  );
}

/** Tracker syncs queued before the app last closed. */
export function loadTrackerQueue(): QueuedSync[] {
  try {
    const saved = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter(isQueuedSync) : [];
  } catch {
    return [];
  }
}

export function saveTrackerQueue(queue: QueuedSync[]): void {
  try {
    const tracker = queue.filter(isTrackerSync);
    if (tracker.length === 0) storage()?.removeItem(STORAGE_KEY);
    else storage()?.setItem(STORAGE_KEY, JSON.stringify(tracker));
  } catch {
    // Storage full or unavailable: the queue still works for this run.
  }
}
