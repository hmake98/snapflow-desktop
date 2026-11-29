import { describe, expect, it, vi } from "vitest";
import {
  createLocalStores,
  mapKeyValue,
} from "../../../main/data/local-stores";
import {
  adoptLocalData,
  ADOPTED_TENANT_NAME,
  type LegacyData,
} from "../../../main/data/adopt-local-data";
import { TenantService } from "../../../main/services/tenant";
import { WorkspaceService } from "../../../main/services/workspace";
import { OnboardingService } from "../../../main/services/onboarding";
import type { Snap } from "../../../main/services/issues";

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function services() {
  const stores = createLocalStores(mapKeyValue());
  const all = () => stores;
  return {
    stores,
    tenants: new TenantService(all),
    workspaces: new WorkspaceService(all),
    onboarding: new OnboardingService(all),
  };
}

describe("tenants and workspaces on this computer", () => {
  it("creates an organization and its workspaces, newest first", async () => {
    const { tenants, workspaces } = services();
    const tenant = await tenants.createTenant("me", "Acme Inc");
    const first = await workspaces.createWorkspace("me", tenant.id, "Web");
    const second = await workspaces.createWorkspace("me", tenant.id, "Mobile");

    expect(tenant.slug).toBe("acme-inc");
    expect(await tenants.getTenantByOwner("me")).toEqual(tenant);
    expect(
      (await workspaces.listWorkspaces(tenant.id)).map((ws) => ws.id).sort()
    ).toEqual([first.id, second.id].sort());
    expect(await workspaces.getUserWorkspaces("me")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: first.id,
          role: "owner",
          tenantName: "Acme Inc",
        }),
      ])
    );
  });

  it("refuses a second workspace with the same name", async () => {
    const { tenants, workspaces } = services();
    const tenant = await tenants.createTenant("me", "Acme");
    await workspaces.createWorkspace("me", tenant.id, "Web");

    await expect(
      workspaces.createWorkspace("me", tenant.id, "web")
    ).rejects.toThrow('A workspace with the name "web" already exists');
  });

  it("renames a workspace and keeps slugs unique", async () => {
    const { tenants, workspaces } = services();
    const tenant = await tenants.createTenant("me", "Acme");
    await workspaces.createWorkspace("me", tenant.id, "Web App");
    const other = await workspaces.createWorkspace("me", tenant.id, "Other");

    const renamed = await workspaces.updateWorkspace(other.id, "me", {
      name: "Web-App",
    });

    expect(renamed.name).toBe("Web-App");
    expect(renamed.slug).toBe("web-app-2");
  });

  it("keeps at least one workspace", async () => {
    const { tenants, workspaces } = services();
    const tenant = await tenants.createTenant("me", "Acme");
    const only = await workspaces.createWorkspace("me", tenant.id, "Web");

    await expect(workspaces.deleteWorkspace(only.id, "me")).rejects.toThrow(
      "Keep at least one workspace"
    );
  });

  it("lets only the owner change an organization", async () => {
    const { tenants } = services();
    const tenant = await tenants.createTenant("me", "Acme");

    await expect(
      tenants.updateTenant(tenant.id, "someone-else", { name: "Taken" })
    ).rejects.toThrow("Only the tenant owner");
    expect(
      (await tenants.updateTenant(tenant.id, "me", { name: "Acme Labs" })).slug
    ).toBe("acme-labs");
  });

  it("remembers the onboarding step", async () => {
    const { onboarding } = services();
    expect(await onboarding.getProgress()).toBeNull();

    await onboarding.setStep(3);
    expect(await onboarding.getProgress()).toEqual({
      currentStep: 3,
      isComplete: false,
    });

    await onboarding.complete();
    expect((await onboarding.getProgress())?.isComplete).toBe(true);
  });
});

function legacy(
  snaps: Partial<Snap>[],
  cached: LegacyData["cachedAccount"] = () => null,
  active: string | null = null
) {
  const state = {
    snaps: snaps as Snap[],
    active,
    cleared: 0,
  };
  const data: LegacyData = {
    cachedAccount: cached,
    snaps: () => state.snaps,
    saveSnaps: (next) => (state.snaps = next),
    activeWorkspaceId: () => state.active,
    setActiveWorkspaceId: (id) => (state.active = id),
    clearServerSession: () => void state.cleared++,
  };
  return { data, state };
}

const ids = () => {
  let n = 0;
  return () => `new-${++n}`;
};

describe("first launch without a server", () => {
  it("starts a new person at onboarding with a local profile", async () => {
    const { stores, onboarding } = services();
    const { data, state } = legacy([]);

    const profile = await adoptLocalData(stores, data, {
      newId: ids(),
      defaultName: "harsh",
      now: () => "2026-11-29T00:00:00.000Z",
    });

    expect(profile).toMatchObject({ id: "new-1", name: "harsh", email: "" });
    expect(stores.profile.get()).toEqual(profile);
    expect(stores.tenants.list()).toEqual([]);
    expect(await onboarding.getProgress()).toBeNull();
    expect(state.cleared).toBe(1);
  });

  it("keeps the earlier account's id, name and email", async () => {
    const { stores } = services();
    const { data } = legacy([], () => ({
      id: "old-user",
      name: "Sam",
      email: "sam@example.com",
      avatarUrl: "https://project.supabase.co/avatar.png",
    }));

    const profile = await adoptLocalData(stores, data, {
      newId: ids(),
      defaultName: "harsh",
    });

    expect(profile).toMatchObject({
      id: "old-user",
      name: "Sam",
      email: "sam@example.com",
    });
    // A server-hosted picture would stop loading, so it is not kept.
    expect(profile.avatarUrl).toBeUndefined();
  });

  it("adopts earlier snaps into local workspaces without touching their files", async () => {
    const { stores, onboarding, workspaces } = services();
    const snaps = [
      {
        id: "SF-1",
        userId: "old-user",
        workspaceId: "ws-a",
        filePath: "/a.png",
      },
      {
        id: "SF-2",
        userId: "teammate",
        workspaceId: "ws-b",
        filePath: "/b.png",
      },
      { id: "SF-3", userId: "old-user", filePath: "/c.png" },
    ];
    const { data, state } = legacy(snaps, () => ({ id: "old-user" }), "ws-b");

    const profile = await adoptLocalData(stores, data, {
      newId: ids(),
      defaultName: "harsh",
    });

    const tenant = stores.tenants.list()[0];
    expect(tenant).toMatchObject({
      name: ADOPTED_TENANT_NAME,
      ownerId: profile.id,
    });
    expect(
      (await workspaces.getUserWorkspaces(profile.id)).map((ws) => [
        ws.id,
        ws.name,
      ])
    ).toEqual([
      ["ws-b", "My Workspace"],
      ["ws-a", "Workspace 2"],
    ]);
    expect(state.snaps).toEqual([
      { ...snaps[0], userId: "old-user" },
      { ...snaps[1], userId: "old-user" },
      { ...snaps[2], userId: "old-user", workspaceId: "ws-b" },
    ]);
    expect(state.active).toBe("ws-b");
    expect((await onboarding.getProgress())?.isComplete).toBe(true);
  });

  it("puts snaps that had no workspace into a new one", async () => {
    const { stores } = services();
    const { data, state } = legacy([{ id: "SF-1", userId: "u" }]);

    await adoptLocalData(stores, data, { newId: ids(), defaultName: "me" });

    const [workspace] = stores.workspaces.list();
    expect(state.snaps[0].workspaceId).toBe(workspace.id);
    expect(state.active).toBe(workspace.id);
  });

  it("finishes on the next launch when the first adoption stopped part-way", async () => {
    const { stores, onboarding } = services();
    const { data, state } = legacy([{ id: "SF-1", userId: "u" }]);
    const failing: LegacyData = {
      ...data,
      saveSnaps: () => {
        throw new Error("disk full");
      },
    };
    const newId = ids();

    await expect(
      adoptLocalData(stores, failing, { newId, defaultName: "me" })
    ).rejects.toThrow("disk full");
    expect(stores.profile.get()).toBeNull();

    const profile = await adoptLocalData(stores, data, {
      newId,
      defaultName: "me",
    });

    expect(profile.id).toBe("new-1");
    expect(stores.tenants.list()).toEqual([
      expect.objectContaining({ name: ADOPTED_TENANT_NAME, ownerId: "new-1" }),
    ]);
    const [workspace] = stores.workspaces.list();
    expect(stores.workspaces.list()).toHaveLength(1);
    expect(state.snaps).toEqual([
      { id: "SF-1", userId: "new-1", workspaceId: workspace.id },
    ]);
    expect(stores.profile.get()).toEqual(profile);
    expect((await onboarding.getProgress())?.isComplete).toBe(true);
    expect(state.cleared).toBe(1);
  });

  it("does nothing once the profile exists", async () => {
    const { stores } = services();
    const first = legacy([{ id: "SF-1", userId: "u", workspaceId: "w" }]);
    const profile = await adoptLocalData(stores, first.data, {
      newId: ids(),
      defaultName: "me",
    });
    const again = legacy([{ id: "SF-9", userId: "x", workspaceId: "z" }]);

    expect(
      await adoptLocalData(stores, again.data, {
        newId: ids(),
        defaultName: "me",
      })
    ).toEqual(profile);
    expect(again.state.snaps[0].userId).toBe("x");
    expect(again.state.cleared).toBe(0);
    expect(stores.workspaces.list()).toHaveLength(1);
  });
});
