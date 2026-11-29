import { useStore, watchAccount } from "../store/useStore";
import type { Workspace, WorkspaceWithRole } from "../types";

/**
 * Applies a workspace list result to the store. A loaded list opens the saved
 * workspace, or else the first. Without a list, the saved one stays open, or is
 * opened by ID with no role, which is enough to show its local snaps. Anything
 * else that was open is closed. Nothing is applied if the account changes.
 */
export async function activateWorkspace(result: {
  success: boolean;
  data?: WorkspaceWithRole[];
}): Promise<void> {
  const accountChanged = watchAccount();
  const saved = await window.api.getActiveWorkspaceId();
  if (accountChanged()) return;
  const savedId = saved.success ? saved.data : null;
  const { activeWorkspace, setActiveWorkspace, setCurrentUserRole } =
    useStore.getState();

  if (!result.success) {
    if (savedId !== activeWorkspace?.id) {
      setActiveWorkspace(savedId ? ({ id: savedId } as Workspace) : null);
      setCurrentUserRole(null);
    }
    return;
  }

  const list = result.data ?? [];
  const workspace = list.find((w) => w.id === savedId) ?? list[0];

  setActiveWorkspace(workspace ?? null);
  setCurrentUserRole(workspace?.role ?? null);
  if (workspace) await window.api.setActiveWorkspace(workspace.id);
}
