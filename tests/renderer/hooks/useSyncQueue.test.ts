import { afterEach, describe, expect, it, vi } from "vitest";
import { useSyncQueue } from "../../../renderer/hooks/useSyncQueue";
import { useStore } from "../../../renderer/store/useStore";

vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
  useRef: (current: unknown) => ({ current }),
}));
vi.mock("../../../renderer/store/useStore", async (importOriginal) => {
  const { useStore: store } =
    await importOriginal<typeof import("../../../renderer/store/useStore")>();
  return {
    useStore: Object.assign(
      (select: (state: unknown) => unknown) => select(store.getState()),
      store
    ),
  };
});

describe("a manual sync queued while offline", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["syncIssue", "GitHub Sync"],
    ["syncIssueToZoho", "Zoho Sync"],
  ] as const)("shows the result of %s once it runs", async (type, title) => {
    const message = "description left unchanged";
    const showNotification = vi.fn();
    const sync = vi.fn().mockResolvedValue({
      success: true,
      data: { message },
    });
    vi.stubGlobal("window", { api: { [type]: sync, showNotification } });
    useStore.getState().addToSyncQueue({
      type,
      params: { issueId: "SF-1", connectorId: "c" },
    });

    useSyncQueue(vi.fn());

    await vi.waitFor(() =>
      expect(showNotification).toHaveBeenCalledWith(title, message)
    );
    expect(useStore.getState().syncQueue).toEqual([]);
  });
});
