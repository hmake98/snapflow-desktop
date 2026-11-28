import type { Workspace, WorkspaceWithRole } from "../types";

/**
 * Picks the workspace to open and saves it as the active one: the saved one if
 * listed, else the first. If the list could not be loaded, the saved one is
 * known by ID only, which is enough to show its local snaps.
 */
export async function resolveActiveWorkspace(result: {
  success: boolean;
  data?: WorkspaceWithRole[];
}): Promise<(Workspace & Partial<WorkspaceWithRole>) | null> {
  const saved = await window.api.getActiveWorkspaceId();
  const savedId = saved.success ? saved.data : null;
  const list = result.data ?? [];
  const workspace = result.success
    ? (list.find((w) => w.id === savedId) ?? list[0])
    : savedId
      ? ({ id: savedId } as Workspace)
      : undefined;
  if (!workspace) return null;

  await window.api.setActiveWorkspace(workspace.id);
  return workspace;
}
