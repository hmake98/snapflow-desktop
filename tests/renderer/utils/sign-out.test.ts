import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "../../../renderer/store/useStore";
import type { Workspace } from "../../../renderer/types";
import { signOut } from "../../../renderer/utils/sign-out";

describe("signOut", () => {
  const logout = vi.fn();

  beforeEach(() => {
    logout.mockReset();
    vi.stubGlobal("window", { api: { logout } });
    useStore.getState().setActiveWorkspace({ id: "ws-previous" } as Workspace);
    useStore.getState().syncedWorkspaces.add("ws-previous");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("ends the session and forgets the workspace", async () => {
    logout.mockResolvedValue({ success: true });

    await signOut();

    expect(logout).toHaveBeenCalledTimes(1);
    expect(useStore.getState().activeWorkspace).toBeNull();
    expect(useStore.getState().syncedWorkspaces.size).toBe(0);
  });

  it("forgets the workspace without waiting for the session to end", () => {
    logout.mockReturnValue(new Promise(() => {}));

    void signOut();

    expect(logout).toHaveBeenCalledTimes(1);
    expect(useStore.getState().activeWorkspace).toBeNull();
  });

  it("forgets the workspace even if ending the session fails", async () => {
    logout.mockRejectedValue(new Error("unavailable"));

    await expect(signOut()).rejects.toThrow("unavailable");

    expect(useStore.getState().activeWorkspace).toBeNull();
  });
});
