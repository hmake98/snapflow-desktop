/**
 * The person using SnapFlow on this computer. The profile is created on first
 * launch and kept locally, with or without an account (`account.ts`).
 */

import os from "os";
import { randomUUID } from "crypto";
import Store from "electron-store";
import log from "electron-log";
import {
  adoptLocalData,
  type CachedAccount,
  type LegacyData,
} from "../data/adopt-local-data";
import { localStores } from "../data/local-stores";
import type { DataStores, Profile } from "../data/stores";
import { storageManager } from "../utils/storage";
import { snapService } from "./issues";
import { homeScreenSettings } from "./settings";

const AVATAR_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

function defaultName(): string {
  try {
    return os.userInfo().username || "You";
  } catch {
    return "You";
  }
}

/** Earlier versions' stores, read once on the first no-server launch. */
export const electronLegacyData: LegacyData = {
  cachedAccount() {
    const session = new Store({ name: "snapflow-session" }) as any;
    return (session.get("user") as CachedAccount | null) ?? null;
  },
  snaps: () => snapService.getSnaps(),
  saveSnaps: (snaps) => snapService.replaceAllSnaps(snaps),
  activeWorkspaceId: () => homeScreenSettings.get().activeWorkspaceId,
  setActiveWorkspaceId: (id) => {
    homeScreenSettings.update({ activeWorkspaceId: id });
  },
  clearServerSession() {
    for (const name of [
      "snapflow-supabase-storage",
      "snapflow-secure-config",
    ]) {
      try {
        (new Store({ name }) as any).clear();
      } catch (error) {
        log.warn(`[Profile] Could not clear ${name}:`, error);
      }
    }
  },
};

export class ProfileService {
  private profile: Profile | null = null;

  constructor(
    private readonly stores: () => DataStores = localStores,
    private readonly legacy: LegacyData = electronLegacyData
  ) {}

  /** Create or load the profile and point the snap library at its folder. */
  async initialize(): Promise<Profile> {
    this.profile = await adoptLocalData(this.stores(), this.legacy, {
      newId: randomUUID,
      defaultName: defaultName(),
    });
    storageManager.setCurrentUser(this.profile.id);
    await storageManager.ensureDirectories();
    return this.profile;
  }

  isInitialized(): boolean {
    return this.profile !== null;
  }

  getProfile(): Profile | null {
    return this.profile;
  }

  getUserId(): string | null {
    return this.profile?.id ?? null;
  }

  private save(changes: Partial<Profile>): Profile {
    if (!this.profile) throw new Error("Profile not ready yet");
    this.profile = {
      ...this.profile,
      ...changes,
      id: this.profile.id,
      updatedAt: new Date().toISOString(),
    };
    this.stores().profile.set(this.profile);
    return this.profile;
  }

  updateProfile(updates: { name?: string; email?: string }): Profile {
    const changes: Partial<Profile> = {};
    if (updates.name !== undefined) {
      const name = updates.name.trim();
      if (!name) throw new Error("Name is required");
      changes.name = name;
    }
    if (updates.email !== undefined) changes.email = updates.email.trim();
    return this.save(changes);
  }

  /**
   * Record which account is using this computer's data. The profile keeps its
   * own ID, which names the snap folder, so no snap is moved.
   */
  linkAccount(account: { id: string; email: string; name: string }): Profile {
    if (!this.profile) throw new Error("Profile not ready yet");
    const linked = this.profile.account;
    if (linked?.id === account.id && linked.email === account.email) {
      return this.profile;
    }
    const changes: Partial<Profile> = {
      account: {
        id: account.id,
        email: account.email,
        linkedAt: new Date().toISOString(),
      },
    };
    if (!linked) {
      if (!this.profile.email) changes.email = account.email;
      if (account.name && this.profile.name === defaultName()) {
        changes.name = account.name;
      }
    }
    return this.save(changes);
  }

  /** Kept as a data URL in the profile, so it needs no file or server. */
  setAvatar(data: Buffer, mimeType: string): Profile {
    if (!AVATAR_TYPES.includes(mimeType)) {
      throw new Error("Please select a JPG, PNG, GIF, or WebP image.");
    }
    if (data.length > AVATAR_MAX_BYTES) {
      throw new Error("Avatar must be under 2 MB.");
    }
    return this.save({
      avatarUrl: `data:${mimeType};base64,${data.toString("base64")}`,
    });
  }

  removeAvatar(): Profile {
    return this.save({ avatarUrl: undefined });
  }
}

export const profileService = new ProfileService();
