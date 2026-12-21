import Store from "electron-store";
import { generateIssueId } from "../utils/id-generator";
import { storageManager } from "../utils/storage";
import { withoutTypedText } from "./debug-collector/recorded-activity";
import log from "electron-log";
import type { TrackerFingerprint, TrackerLink } from "./connectors";
import { captureContextService, type CaptureContext } from "./capture-context";

interface SessionSnapData {
  sessionId: string;
  duration: number; // ms
  screenshotCount: number;
  eventCount: number;
  screenshotPaths: string[];
  /** Set by versions that had cloud sync; no longer written. */
  cloudScreenshotUrls?: string[];
  timeline: unknown[];
  /** Per-screenshot active window/app metadata (parallel to screenshotPaths) */
  windowContexts?: Array<{
    appName: string;
    windowTitle: string;
    url?: string;
    bounds?: { x: number; y: number; width: number; height: number };
  }>;
}

export interface Snap {
  id: string;
  title: string;
  description?: string;
  type: "screenshot" | "session";
  timestamp: string;
  filePath: string;
  thumbnailPath?: string;
  cloudFileUrl?: string;
  cloudThumbnailUrl?: string;
  syncStatus: "local" | "synced" | "syncing" | "failed";
  syncedTo?: TrackerLink[];
  userId: string;
  workspaceId?: string;
  tags?: string[];
  sessionData?: SessionSnapData;
  /** The snap's `context.json`; snaps saved before it existed have none. */
  contextPath?: string;
  [key: string]: unknown;
}

// Backwards compatibility alias
type Issue = Snap;

const store = new Store<{ snaps: Snap[]; typedTextRemoved: boolean }>({
  name: "snapflow-snaps",
  defaults: {
    snaps: [],
    typedTextRemoved: false,
  },
});

/** The snap itself when its session activity holds no typed text. */
function cleanSnap<T extends { sessionData?: unknown }>(snap: T): T {
  const sessionData = withoutTypedText(snap.sessionData);
  return sessionData === snap.sessionData ? snap : { ...snap, sessionData };
}

/**
 * Saves the snap's context beside its metadata. A failure is logged and the
 * snap is saved without one: capture never fails because of its context.
 */
async function withContext(
  snap: Snap,
  context: CaptureContext | undefined
): Promise<Snap> {
  if (!context) return snap;
  try {
    const contextPath = await captureContextService.write(snap.id, context);
    return { ...snap, contextPath };
  } catch (error) {
    log.warn("[Snap Service] Saving the capture context failed:", error);
    return snap;
  }
}

/** Every local file a snap refers to. */
function snapFiles(snap: Snap): string[] {
  return [
    snap.filePath,
    snap.thumbnailPath,
    ...(snap.sessionData?.screenshotPaths ?? []),
  ].filter(Boolean);
}

type SnapEdits = Pick<Partial<Snap>, "title" | "description" | "tags">;

/**
 * The part of an edit from the app window that it may change: title,
 * description and tags. Paths, IDs, tracker links and sync state are set by
 * the main process only.
 */
export function snapEditsFromWindow(updates: unknown): SnapEdits {
  const edits: SnapEdits = {};
  if (!updates || typeof updates !== "object") return edits;
  const { title, description, tags } = updates as Record<string, unknown>;
  if (title !== undefined) {
    if (typeof title !== "string") throw new Error("Invalid snap title");
    edits.title = title;
  }
  if (description !== undefined) {
    if (typeof description !== "string") {
      throw new Error("Invalid snap description");
    }
    edits.description = description;
  }
  if (tags !== undefined) {
    if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string")) {
      throw new Error("Invalid snap tags");
    }
    edits.tags = tags;
  }
  return edits;
}

export class SnapService {
  async createSessionSnap(
    userId: string,
    title: string,
    sessionData: SessionSnapData,
    description?: string,
    workspaceId?: string,
    context?: CaptureContext
  ): Promise<Snap> {
    const firstScreenshot = sessionData.screenshotPaths[0] ?? "";
    const snap = await withContext(
      {
        id: generateIssueId(),
        title,
        description,
        type: "session",
        timestamp: new Date().toISOString(),
        filePath: firstScreenshot,
        thumbnailPath: firstScreenshot,
        syncStatus: "local",
        syncedTo: [],
        userId,
        workspaceId,
        sessionData: withoutTypedText(sessionData),
      },
      context
    );

    const snaps = (store as any).get("snaps");
    snaps.push(snap);
    (store as any).set("snaps", snaps);
    await storageManager.saveMetadata(snap.id, snap);

    return snap;
  }

  async createSnap(
    userId: string,
    title: string,
    type: "screenshot",
    filePath: string,
    description?: string,
    thumbnailPath?: string,
    workspaceId?: string,
    context?: CaptureContext
  ): Promise<Snap> {
    const snap = await withContext(
      {
        id: generateIssueId(),
        title,
        description,
        type,
        timestamp: new Date().toISOString(),
        filePath,
        thumbnailPath,
        syncStatus: "local",
        syncedTo: [],
        userId,
        workspaceId,
      },
      context
    );

    const snaps = (store as any).get("snaps");
    snaps.push(snap);

    (store as any).set("snaps", snaps);

    // Save metadata to file system
    await storageManager.saveMetadata(snap.id, snap);

    return snap;
  }

  getSnaps(userId?: string, workspaceId?: string): Snap[] {
    const snaps = (store as any).get("snaps");
    let filtered = userId
      ? snaps.filter((snap) => snap.userId === userId)
      : snaps;

    if (workspaceId) {
      filtered = filtered.filter(
        (snap: Snap) => snap.workspaceId === workspaceId
      );
    }

    return filtered;
  }

  /** Replace the snap list without touching any snap's files. */
  replaceAllSnaps(snaps: Snap[]): void {
    (store as any).set("snaps", snaps);
  }

  getSnapById(snapId: string): Snap | undefined {
    const snaps = (store as any).get("snaps");
    return snaps.find((snap) => snap.id === snapId);
  }

  async updateSnap(snapId: string, updates: Partial<Snap>): Promise<Snap> {
    const snaps = (store as any).get("snaps");
    const index = snaps.findIndex((snap) => snap.id === snapId);

    if (index === -1) {
      log.error("[Snap Service] ✗ Snap not found");
      throw new Error("Snap not found");
    }

    const updatedSnap = cleanSnap<Snap>({
      ...snaps[index],
      ...updates,
      id: snapId, // Ensure ID doesn't change
    });

    snaps[index] = updatedSnap;

    (store as any).set("snaps", snaps);

    // Update metadata in file system
    await storageManager.saveMetadata(snapId, updatedSnap);

    return updatedSnap;
  }

  /**
   * One-time cleanup of typed text saved by earlier versions, in the snap
   * store and in every meta.json on disk.
   */
  async removeRecordedText(): Promise<void> {
    if ((store as any).get("typedTextRemoved")) return;

    const snaps = (store as any).get("snaps");
    (store as any).set("snaps", snaps.map(cleanSnap));
    await storageManager.updateAllMetadata(cleanSnap);

    (store as any).set("typedTextRemoved", true);
  }

  async deleteSnap(snapId: string): Promise<void> {
    const snaps: Snap[] = (store as any).get("snaps");
    const target = snaps.find((snap) => snap.id === snapId);
    const others = snaps.filter((snap) => snap.id !== snapId);

    // Unlist first so that a sync running now cannot write the snap's files back.
    (store as any).set("snaps", others);

    try {
      await storageManager.deleteIssue(
        snapId,
        target ? snapFiles(target) : [],
        ([] as string[]).concat(...others.map(snapFiles))
      );
    } catch (error) {
      // Keep the snap listed so that deleting it can be tried again.
      if (target) {
        (store as any).set("snaps", (store as any).get("snaps").concat(target));
      }
      throw error;
    }
  }

  async updateSyncStatus(
    snapId: string,
    status: "local" | "synced" | "syncing" | "failed",
    syncInfo?: TrackerLink
  ): Promise<Snap> {
    const snaps = (store as any).get("snaps");
    const index = snaps.findIndex((snap) => snap.id === snapId);

    if (index === -1) {
      throw new Error("Snap not found");
    }

    snaps[index].syncStatus = status;

    if (syncInfo) {
      if (!snaps[index].syncedTo) {
        snaps[index].syncedTo = [];
      }
      // Check if platform already exists
      const existingIndex = snaps[index].syncedTo!.findIndex(
        (sync) => sync.platform === syncInfo.platform
      );
      if (existingIndex !== -1) {
        const existing = snaps[index].syncedTo![existingIndex];
        snaps[index].syncedTo![existingIndex] =
          existing.externalId === syncInfo.externalId
            ? {
                ...syncInfo,
                fingerprint: {
                  ...existing.fingerprint,
                  ...syncInfo.fingerprint,
                },
              }
            : syncInfo;
      } else {
        snaps[index].syncedTo!.push(syncInfo);
      }
    }

    (store as any).set("snaps", snaps);

    // Update metadata in file system
    await storageManager.saveMetadata(snapId, snaps[index]);

    return snaps[index];
  }

  async recordTrackerFingerprint(
    snapId: string,
    platform: string,
    fingerprint: TrackerFingerprint
  ): Promise<void> {
    const snap = this.getSnapById(snapId);
    if (!snap?.syncedTo) return;

    await this.updateSnap(snapId, {
      syncedTo: snap.syncedTo.map((link) =>
        link.platform === platform
          ? { ...link, fingerprint: { ...link.fingerprint, ...fingerprint } }
          : link
      ),
    });
  }

  getSnapsByDateRange(startDate: Date, endDate: Date, userId?: string): Snap[] {
    const snaps = this.getSnaps(userId);
    return snaps.filter((snap) => {
      const snapDate = new Date(snap.timestamp);
      return snapDate >= startDate && snapDate <= endDate;
    });
  }

  searchSnaps(query: string, userId?: string): Snap[] {
    const snaps = this.getSnaps(userId);
    const lowerQuery = query.toLowerCase();

    return snaps.filter(
      (snap) =>
        snap.title.toLowerCase().includes(lowerQuery) ||
        snap.description?.toLowerCase().includes(lowerQuery) ||
        snap.id.toLowerCase().includes(lowerQuery)
    );
  }
}

// Backwards compatibility: IssueService is an alias for SnapService
export class IssueService extends SnapService {
  async createIssue(
    userId: string,
    title: string,
    type: "screenshot",
    filePath: string,
    description?: string,
    thumbnailPath?: string,
    workspaceId?: string,
    context?: CaptureContext
  ): Promise<Issue> {
    if (
      !storageManager.isLibraryFile(filePath) ||
      (thumbnailPath && !storageManager.isLibraryFile(thumbnailPath))
    ) {
      throw new Error("Snap files must be in the SnapFlow library");
    }
    return this.createSnap(
      userId,
      title,
      type,
      filePath,
      description,
      thumbnailPath,
      workspaceId,
      context
    );
  }

  getIssues(userId?: string, workspaceId?: string): Issue[] {
    return this.getSnaps(userId, workspaceId);
  }

  getIssueById(issueId: string): Issue | undefined {
    return this.getSnapById(issueId);
  }

  async updateIssue(issueId: string, updates: Partial<Issue>): Promise<Issue> {
    return this.updateSnap(issueId, updates);
  }

  async deleteIssue(issueId: string): Promise<void> {
    return this.deleteSnap(issueId);
  }

  getIssuesByDateRange(
    startDate: Date,
    endDate: Date,
    userId?: string
  ): Issue[] {
    return this.getSnapsByDateRange(startDate, endDate, userId);
  }

  searchIssues(query: string, userId?: string): Issue[] {
    return this.searchSnaps(query, userId);
  }
}

export const snapService = new SnapService();
export const issueService = new IssueService();
