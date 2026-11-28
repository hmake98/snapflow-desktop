import { useStore } from "../store/useStore";
import type { Workspace, WorkspaceWithRole } from "../types";

/**
 * Applies a workspace list result to the store. A loaded list opens the saved
 * workspace, or else the first. Without a list, and with none open, the saved
 * one is opened by ID with no role, which is enough to show its local snaps.
 */
export async function activateWorkspace(result: {
  success: boolean;
  data?: WorkspaceWithRole[];
}): Promise<void> {
  const saved = await window.api.getActiveWorkspaceId();
  const savedId = saved.success ? saved.data : null;
  const { activeWorkspace, setActiveWorkspace, setCurrentUserRole } =
    useStore.getState();

  if (!result.success) {
    if (!activeWorkspace && savedId) {
      setActiveWorkspace({ id: savedId } as Workspace);
    }
    return;
  }

  const list = result.data ?? [];
  const workspace = list.find((w) => w.id === savedId) ?? list[0];
  if (!workspace) return;

  setActiveWorkspace(workspace);
  setCurrentUserRole(workspace.role ?? null);
  await window.api.setActiveWorkspace(workspace.id);
}
