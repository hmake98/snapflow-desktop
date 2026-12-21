import Store from "electron-store";
import log from "electron-log";
import { storageManager } from "../utils/storage";
import type { ContextEnvironment } from "./capture-context/types";

/** A finished capture session the user has not yet saved or discarded. */
export interface PendingSession {
  id: string;
  start_time: number;
  end_time: number | null;
  events: unknown[];
  screenshots: {
    id: string;
    timestamp: number;
    file_path: string;
    trigger: string;
    windowMeta?: {
      appName: string;
      windowTitle: string;
      url?: string;
      bounds?: { x: number; y: number; width: number; height: number };
    };
  }[];
  timeline: unknown[];
  environment?: { os: string; screen: string; appVersion: string };
  contextEnvironment?: ContextEnvironment;
}

/** The review record for a stopped session. */
export function sessionForReview(
  session: Omit<PendingSession, "timeline">,
  timeline: unknown[]
): PendingSession {
  return {
    id: session.id,
    start_time: session.start_time,
    end_time: session.end_time,
    events: session.events,
    screenshots: session.screenshots,
    timeline,
    environment: session.environment,
    contextEnvironment: session.contextEnvironment,
  };
}

const store = new Store<{ session: PendingSession | null }>({
  name: "snapflow-pending-session",
  defaults: { session: null },
});

/**
 * Keeps the session awaiting review on disk, so quitting or a crash before
 * the user saves it does not lose the recording.
 */
export class PendingSessionStore {
  load(): PendingSession | null {
    try {
      const session = store.get("session");
      return session && Array.isArray(session.screenshots) ? session : null;
    } catch (error) {
      log.warn("[Session] Could not read the unsaved session:", error);
      return null;
    }
  }

  /** Keep the session, unless a different one is already awaiting review. */
  save(session: PendingSession): boolean {
    const current = this.load();
    if (current && current.id !== session.id) return false;
    store.set("session", session);
    return true;
  }

  clear(): void {
    store.set("session", null);
  }

  /** Forget the session and remove the screenshots it took. */
  async discard(session: PendingSession): Promise<void> {
    this.clear();
    await storageManager.deleteIssue(
      session.id,
      session.screenshots.map((shot) => shot.file_path)
    );
  }
}

export const pendingSessionStore = new PendingSessionStore();
