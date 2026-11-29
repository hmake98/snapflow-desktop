import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSyncQueue } from "../../../renderer/hooks/useSyncQueue";
import { useStore } from "../../../renderer/store/useStore";
import { loadTrackerQueue } from "../../../renderer/utils/tracker-queue";

vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
  useRef: (current: unknown) => ({ current }),
}));
vi.mock("../../../renderer/store/useStore", async (importOriginal) => {
  const { useStore: store, ...rest } =
    await importOriginal<typeof import("../../../renderer/store/useStore")>();
  return {
    ...rest,
    useStore: Object.assign(
      (select: (state: unknown) => unknown) => select(store.getState()),
      store
    ),
  };
});

const disk = new Map<string, string>();
const localStorageStub = {
  getItem: (key: string) => disk.get(key) ?? null,
  setItem: (key: string, value: string) => disk.set(key, value),
  removeItem: (key: string) => disk.delete(key),
};

const issue = { issueId: "SF-1", connectorId: "c" };

beforeEach(() => {
  disk.clear();
  vi.stubGlobal("localStorage", localStorageStub);
  useStore.setState({ syncQueue: [], isOnline: true });
  disk.clear();
});

afterEach(() => vi.unstubAllGlobals());

describe("GitHub and Zoho syncs queued while offline", () => {
  it("are still queued after the app restarts", async () => {
    useStore.getState().setIsOnline(false);
    vi.stubGlobal("window", { api: { showNotification: vi.fn() } });
    const hook = useSyncQueue(vi.fn());
    await hook.syncIssue(issue.issueId, issue.connectorId);
    await hook.syncIssueToZoho(issue.issueId, issue.connectorId);
    useStore.getState().addToSyncQueue({
      type: "syncToCloud",
      params: { userId: "u", workspaceId: "w" },
    });

    // What the store starts with on the next launch.
    expect(loadTrackerQueue().map((item) => item.type)).toEqual([
      "syncIssue",
      "syncIssueToZoho",
    ]);
  });

  it("are queued once however often the button is pressed", async () => {
    useStore.getState().setIsOnline(false);
    vi.stubGlobal("window", { api: { showNotification: vi.fn() } });
    const hook = useSyncQueue(vi.fn());

    await hook.syncIssue(issue.issueId, issue.connectorId);
    await hook.syncIssue(issue.issueId, issue.connectorId);

    expect(useStore.getState().syncQueue).toHaveLength(1);
  });

  it("show as failed instead of retrying forever, until retried", async () => {
    const syncIssue = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: "Repository not found" })
      .mockResolvedValueOnce({ success: true, data: { message: "Created" } });
    const showNotification = vi.fn();
    vi.stubGlobal("window", { api: { syncIssue, showNotification } });
    useStore.getState().addToSyncQueue({ type: "syncIssue", params: issue });

    useSyncQueue(vi.fn());
    await vi.waitFor(() =>
      expect(useStore.getState().syncQueue[0].failedAt).toBeDefined()
    );
    expect(showNotification).toHaveBeenCalledWith(
      "GitHub Sync Failed",
      "Repository not found"
    );

    const hook = useSyncQueue(vi.fn());
    expect(hook.failedSyncs).toHaveLength(1);
    expect(syncIssue).toHaveBeenCalledTimes(1);

    hook.retry(hook.failedSyncs[0].id);
    await vi.waitFor(() => expect(useStore.getState().syncQueue).toEqual([]));
    expect(syncIssue).toHaveBeenCalledTimes(2);
  });

  it("are retried when Retry is pressed while another sync runs", async () => {
    let finishFirst!: (result: unknown) => void;
    const syncIssue = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise((resolve) => (finishFirst = resolve))
      )
      .mockResolvedValue({ success: true, data: { message: "Created" } });
    vi.stubGlobal("window", {
      api: { syncIssue, showNotification: vi.fn() },
    });
    const store = useStore.getState();
    store.addToSyncQueue({ type: "syncIssue", params: issue });
    store.addToSyncQueue({
      type: "syncIssue",
      params: { issueId: "SF-2", connectorId: "c" },
    });
    const [first, second] = useStore.getState().syncQueue;
    store.markSyncFailed(first.id, "offline");
    store.markSyncFailed(second.id, "offline");
    const hook = useSyncQueue(vi.fn());

    hook.retry(first.id);
    await vi.waitFor(() => expect(syncIssue).toHaveBeenCalledTimes(1));
    hook.retry(second.id);
    finishFirst({ success: false, error: "Repository not found" });

    await vi.waitFor(() =>
      expect(syncIssue).toHaveBeenLastCalledWith("SF-2", "c")
    );
    await vi.waitFor(() =>
      expect(useStore.getState().syncQueue.map((q) => q.id)).toEqual([first.id])
    );
    expect(useStore.getState().syncQueue[0].failedAt).toBeDefined();
  });

  it("can be dismissed", async () => {
    vi.stubGlobal("window", { api: { showNotification: vi.fn() } });
    const hook = useSyncQueue(vi.fn());

    hook.recordFailure("syncIssueToZoho", "SF-1", "c", "Token expired");
    const [failed] = useStore.getState().syncQueue;
    expect(failed.error).toBe("Token expired");

    hook.dismiss(failed.id);
    expect(useStore.getState().syncQueue).toEqual([]);
    expect(disk.size).toBe(0);
  });

  it("start empty when the saved queue is damaged", () => {
    disk.set("snapflow-tracker-sync-queue", "{not json");
    expect(loadTrackerQueue()).toEqual([]);
    disk.set("snapflow-tracker-sync-queue", JSON.stringify([{ id: 1 }]));
    expect(loadTrackerQueue()).toEqual([]);
  });
});
