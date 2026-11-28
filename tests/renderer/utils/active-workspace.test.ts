import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "../../../renderer/store/useStore";
import type { WorkspaceWithRole } from "../../../renderer/types";
import { activateWorkspace } from "../../../renderer/utils/active-workspace";

const list = [
  { id: "ws-first", name: "First", role: "member" },
  { id: "ws-saved", name: "Saved", role: "admin" },
] as WorkspaceWithRole[];

const loaded = { success: true, data: list };
const failed = { success: false };

describe("activateWorkspace", () => {
  const getActiveWorkspaceId = vi.fn();
  const setActiveWorkspace = vi.fn();

  const opened = () => ({
    workspace: useStore.getState().activeWorkspace,
    role: useStore.getState().currentUserRole,
  });

  beforeEach(() => {
    vi.resetAllMocks();
    useStore.getState().resetStore();
    getActiveWorkspaceId.mockResolvedValue({ success: true, data: "ws-saved" });
    vi.stubGlobal("window", {
      api: { getActiveWorkspaceId, setActiveWorkspace },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("opens the saved workspace without a role if the list fails", async () => {
    await activateWorkspace(failed);

    expect(opened()).toEqual({ workspace: { id: "ws-saved" }, role: null });
  });

  it("replaces it, with its role, once the list loads", async () => {
    await activateWorkspace(failed);

    await activateWorkspace(loaded);

    expect(opened()).toEqual({ workspace: list[1], role: "admin" });
  });

  it("keeps an open workspace and role if a later list fails", async () => {
    await activateWorkspace(loaded);

    await activateWorkspace(failed);

    expect(opened()).toEqual({ workspace: list[1], role: "admin" });
  });

  it("opens and saves the first workspace if none is saved", async () => {
    getActiveWorkspaceId.mockResolvedValue({ success: true, data: null });

    await activateWorkspace(loaded);

    expect(opened()).toEqual({ workspace: list[0], role: "member" });
    expect(setActiveWorkspace).toHaveBeenCalledWith("ws-first");
  });

  it.each([
    ["there is no list and nothing saved", failed],
    ["the account has no workspaces", { success: true, data: [] }],
  ])("opens nothing when %s", async (_, result) => {
    getActiveWorkspaceId.mockResolvedValue({ success: true, data: null });

    await activateWorkspace(result);

    expect(opened()).toEqual({ workspace: null, role: null });
    expect(setActiveWorkspace).not.toHaveBeenCalled();
  });
});
