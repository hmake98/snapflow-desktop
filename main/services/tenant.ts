import { randomUUID } from "crypto";
import type { Tenant } from "../../renderer/types";
import type { DataStores } from "../data/stores";
import { localStores } from "../data/local-stores";

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/** `name`'s slug, with -2, -3, … appended until no other record uses it. */
export function uniqueSlug(name: string, taken: string[]): string {
  const base = slugify(name) || "workspace";
  let slug = base;
  for (let attempt = 2; taken.includes(slug); attempt++) {
    slug = `${base}-${attempt}`;
  }
  return slug;
}

export class TenantService {
  constructor(
    private readonly stores: () => Pick<DataStores, "tenants"> = localStores
  ) {}

  private get tenants() {
    return this.stores().tenants;
  }

  async createTenant(
    userId: string,
    name: string,
    description?: string
  ): Promise<Tenant> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Organization name is required");
    const others = this.tenants.list();
    if (others.some((t) => t.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(
        `Organization name "${trimmed}" is already taken. Please choose a different name.`
      );
    }

    const now = new Date().toISOString();
    return this.tenants.put({
      id: randomUUID(),
      name: trimmed,
      slug: uniqueSlug(
        trimmed,
        others.map((t) => t.slug)
      ),
      description: description || undefined,
      ownerId: userId,
      createdAt: now,
      updatedAt: now,
    });
  }

  async getTenantByOwner(userId: string): Promise<Tenant | null> {
    return this.tenants.list().find((t) => t.ownerId === userId) ?? null;
  }

  async getTenantById(tenantId: string): Promise<Tenant | null> {
    return this.tenants.get(tenantId);
  }

  async updateTenant(
    tenantId: string,
    userId: string,
    updates: { name?: string; description?: string }
  ): Promise<Tenant> {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) throw new Error("Tenant not found");
    if (tenant.ownerId !== userId) {
      throw new Error("Only the tenant owner can update tenant details");
    }

    const next: Tenant = { ...tenant, updatedAt: new Date().toISOString() };
    if (updates.name !== undefined) {
      const trimmed = updates.name.trim();
      if (!trimmed) throw new Error("Organization name is required");
      next.name = trimmed;
      next.slug = uniqueSlug(
        trimmed,
        this.tenants
          .list()
          .filter((t) => t.id !== tenantId)
          .map((t) => t.slug)
      );
    }
    if (updates.description !== undefined) {
      next.description = updates.description || undefined;
    }
    return this.tenants.put(next);
  }
}

export const tenantService = new TenantService();
