import { randomUUID } from "crypto";
import type { UserRole, Workspace } from "../../renderer/types";
import type { DataStores } from "../data/stores";
import { localStores } from "../data/local-stores";
import { uniqueSlug } from "./tenant";

/**
 * Workspaces kept on this computer. With no server there is one person, who
 * owns every workspace; members and invites return with a team backend.
 */
export class WorkspaceService {
  constructor(
    private readonly stores: () => Pick<
      DataStores,
      "tenants" | "workspaces"
    > = localStores
  ) {}

  private get workspaces() {
    return this.stores().workspaces;
  }

  private inTenant(tenantId: string, exceptId?: string): Workspace[] {
    return this.workspaces
      .list()
      .filter((ws) => ws.tenantId === tenantId && ws.id !== exceptId);
  }

  private checkName(name: string, tenantId: string, exceptId?: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Workspace name is required");
    const lower = trimmed.toLowerCase();
    if (
      this.inTenant(tenantId, exceptId).some(
        (ws) => ws.name.toLowerCase() === lower
      )
    ) {
      throw new Error(
        `A workspace with the name "${trimmed}" already exists in this organization. Please choose a different name.`
      );
    }
    return trimmed;
  }

  private ownedWorkspace(workspaceId: string, userId: string): Workspace {
    const workspace = this.workspaces.get(workspaceId);
    if (!workspace) throw new Error("Workspace not found");
    const tenant = this.stores().tenants.get(workspace.tenantId);
    if (workspace.createdBy !== userId && tenant?.ownerId !== userId) {
      throw new Error("You are not a member of this workspace");
    }
    return workspace;
  }

  /**
   * Add a workspace with an id that already exists elsewhere, such as one
   * whose snaps are on this computer from before.
   */
  adoptWorkspace(
    id: string,
    userId: string,
    tenantId: string,
    name: string
  ): Workspace {
    const existing = this.workspaces.get(id);
    if (existing) return existing;
    const now = new Date().toISOString();
    return this.workspaces.put({
      id,
      tenantId,
      name,
      slug: uniqueSlug(
        name,
        this.inTenant(tenantId).map((ws) => ws.slug)
      ),
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    });
  }

  async createWorkspace(
    userId: string,
    tenantId: string,
    name: string,
    description?: string
  ): Promise<Workspace> {
    if (!this.stores().tenants.get(tenantId)) {
      throw new Error("Organization not found");
    }
    const trimmed = this.checkName(name, tenantId);
    const now = new Date().toISOString();
    return this.workspaces.put({
      id: randomUUID(),
      tenantId,
      name: trimmed,
      slug: uniqueSlug(
        trimmed,
        this.inTenant(tenantId).map((ws) => ws.slug)
      ),
      description: description || undefined,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    });
  }

  async listWorkspaces(tenantId: string): Promise<Workspace[]> {
    return this.inTenant(tenantId).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }

  async getWorkspaceById(id: string): Promise<Workspace | null> {
    return this.workspaces.get(id);
  }

  async updateWorkspace(
    workspaceId: string,
    userId: string,
    updates: { name?: string; description?: string }
  ): Promise<Workspace> {
    const workspace = this.ownedWorkspace(workspaceId, userId);
    const next: Workspace = {
      ...workspace,
      updatedAt: new Date().toISOString(),
    };
    if (updates.name !== undefined) {
      next.name = this.checkName(updates.name, workspace.tenantId, workspaceId);
      next.slug = uniqueSlug(
        next.name,
        this.inTenant(workspace.tenantId, workspaceId).map((ws) => ws.slug)
      );
    }
    if (updates.description !== undefined) {
      next.description = updates.description || undefined;
    }
    return this.workspaces.put(next);
  }

  /** Removes the workspace record only; its snaps stay on disk. */
  async deleteWorkspace(workspaceId: string, userId: string): Promise<void> {
    const workspace = this.ownedWorkspace(workspaceId, userId);
    if (this.inTenant(workspace.tenantId).length <= 1) {
      throw new Error("Keep at least one workspace");
    }
    this.workspaces.remove(workspaceId);
  }

  async getUserWorkspaces(
    userId: string
  ): Promise<(Workspace & { role: UserRole; tenantName?: string })[]> {
    const tenants = this.stores().tenants.list();
    return this.workspaces
      .list()
      .filter(
        (ws) =>
          ws.createdBy === userId ||
          tenants.some((t) => t.id === ws.tenantId && t.ownerId === userId)
      )
      .map((ws) => ({
        ...ws,
        role: "owner" as const,
        tenantName: tenants.find((t) => t.id === ws.tenantId)?.name,
      }));
  }
}

export const workspaceService = new WorkspaceService();
