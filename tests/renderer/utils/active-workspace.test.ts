import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceWithRole } from "../../../renderer/types";
import { resolveActiveWorkspace } from "../../../renderer/utils/active-workspace";

const list = [{ id: "ws-first" }, { id: "ws-saved" }] as WorkspaceWithRole[];

describe("resolveActiveWorkspace", () => {
  const getActiveWorkspaceId = vi.fn();
  const setActiveWorkspace = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    getActiveWorkspaceId.mockResolvedValue({ success: true, data: "ws-saved" });
    vi.stubGlobal("window", {
      api: { getActiveWorkspaceId, setActiveWorkspace },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("opens the saved workspace when the list cannot be loaded", async () => {
    const workspace = await resolveActiveWorkspace({ success: false });

    expect(workspace?.id).toBe("ws-saved");
  });

  it("opens nothing when there is no list and nothing saved", async () => {
    getActiveWorkspaceId.mockResolvedValue({ success: true, data: null });

    expect(await resolveActiveWorkspace({ success: false })).toBeNull();
    expect(setActiveWorkspace).not.toHaveBeenCalled();
  });

  it.each([
    ["the saved workspace", "ws-saved", "ws-saved"],
    ["the first workspace if none is saved", null, "ws-first"],
  ])("opens and saves %s", async (_, saved, expected) => {
    getActiveWorkspaceId.mockResolvedValue({ success: true, data: saved });

    const workspace = await resolveActiveWorkspace({
      success: true,
      data: list,
    });

    expect(workspace?.id).toBe(expected);
    expect(setActiveWorkspace).toHaveBeenCalledWith(expected);
  });

  it("opens nothing for an account without workspaces", async () => {
    expect(
      await resolveActiveWorkspace({ success: true, data: [] })
    ).toBeNull();
  });
});
