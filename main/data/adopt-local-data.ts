/**
 * First launch of the no-server app: create the local profile, and adopt the
 * snaps already on this computer into local workspaces. Snap files are never
 * moved or deleted; only the snap list's owner and workspace fields are set,
 * so earlier snaps stay visible.
 */

import type { Snap } from "../services/issues";
import { TenantService } from "../services/tenant";
import { WorkspaceService } from "../services/workspace";
import { OnboardingService } from "../services/onboarding";
import type { DataStores, Profile } from "./stores";

export interface CachedAccount {
  id?: string;
  name?: string;
  email?: string;
  avatarUrl?: string;
}

/** What earlier, server-backed versions left on this computer. */
export interface LegacyData {
  cachedAccount(): CachedAccount | null;
  snaps(): Snap[];
  saveSnaps(snaps: Snap[]): void;
  activeWorkspaceId(): string | null;
  setActiveWorkspaceId(id: string): void;
  /** Remove the stored sign-in and the server keys earlier versions kept. */
  clearServerSession(): void;
}

export interface AdoptOptions {
  newId: () => string;
  defaultName: string;
  now?: () => string;
}

export const ADOPTED_TENANT_NAME = "My Organization";

function workspaceName(index: number): string {
  return index === 0 ? "My Workspace" : `Workspace ${index + 1}`;
}

/**
 * Returns the local profile, creating it (and adopting earlier snaps) the
 * first time. Safe to call on every launch.
 */
export async function adoptLocalData(
  stores: DataStores,
  legacy: LegacyData,
  options: AdoptOptions
): Promise<Profile> {
  const existing = stores.profile.get();
  if (existing) return existing;

  const now = (options.now ?? (() => new Date().toISOString()))();
  const cached = legacy.cachedAccount();
  // Only an adoption that stopped part-way leaves a tenant without a profile.
  const unfinished = stores.tenants
    .list()
    .find((tenant) => tenant.name === ADOPTED_TENANT_NAME);
  const profile: Profile = {
    // The earlier account id keeps the files in ~/SnapFlow/Users/<id> in use.
    id: cached?.id || unfinished?.ownerId || options.newId(),
    name: cached?.name?.trim() || options.defaultName,
    email: cached?.email ?? "",
    avatarUrl: cached?.avatarUrl?.startsWith("data:")
      ? cached.avatarUrl
      : undefined,
    createdAt: now,
    updatedAt: now,
  };

  const snaps = legacy.snaps();
  if (snaps.length > 0) {
    const all = () => stores;
    const tenants = new TenantService(all);
    const workspaces = new WorkspaceService(all);
    const tenant =
      (await tenants.getTenantByOwner(profile.id)) ??
      (await tenants.createTenant(profile.id, ADOPTED_TENANT_NAME));

    const active = legacy.activeWorkspaceId();
    const ids: string[] = [];
    if (active && snaps.some((snap) => snap.workspaceId === active)) {
      ids.push(active);
    }
    for (const snap of snaps) {
      if (snap.workspaceId && !ids.includes(snap.workspaceId)) {
        ids.push(snap.workspaceId);
      }
    }
    if (ids.length === 0) {
      const adopted = stores.workspaces
        .list()
        .find((ws) => ws.tenantId === tenant.id);
      ids.push(adopted?.id ?? options.newId());
    }
    ids.forEach((id, index) =>
      workspaces.adoptWorkspace(id, profile.id, tenant.id, workspaceName(index))
    );

    legacy.saveSnaps(
      snaps.map((snap) => ({
        ...snap,
        userId: profile.id,
        workspaceId: snap.workspaceId || ids[0],
      }))
    );
    if (!active || !ids.includes(active)) legacy.setActiveWorkspaceId(ids[0]);
    await new OnboardingService(all).complete();
  }

  stores.profile.set(profile);
  legacy.clearServerSession();
  return profile;
}
