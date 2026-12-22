import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileService } from "../../../main/services/profile";
import {
  createLocalStores,
  mapKeyValue,
} from "../../../main/data/local-stores";
import { TrackerApps } from "../../../main/data/tracker-apps";
import type { LegacyData } from "../../../main/data/adopt-local-data";

const storage = vi.hoisted(() => ({
  setCurrentUser: vi.fn(),
  ensureDirectories: vi.fn(),
}));

vi.mock("electron-store", () => ({ default: class {} }));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../main/utils/storage", () => ({ storageManager: storage }));

const noLegacy: LegacyData = {
  cachedAccount: () => ({ id: "old-user", name: "Sam" }),
  snaps: () => [],
  saveSnaps: () => {},
  activeWorkspaceId: () => null,
  setActiveWorkspaceId: () => {},
  clearServerSession: () => {},
};

describe("the local profile", () => {
  let service: ProfileService;

  beforeEach(async () => {
    vi.resetAllMocks();
    const stores = createLocalStores(mapKeyValue());
    service = new ProfileService(() => stores, noLegacy);
  });

  it("is ready after startup and points the library at its folder", async () => {
    expect(service.isInitialized()).toBe(false);

    await service.initialize();

    expect(service.getUserId()).toBe("old-user");
    expect(storage.setCurrentUser).toHaveBeenCalledWith("old-user");
    expect(storage.ensureDirectories).toHaveBeenCalled();
  });

  it("keeps a name and changes the email", async () => {
    await service.initialize();

    expect(() => service.updateProfile({ name: "  " })).toThrow(
      "Name is required"
    );
    expect(service.updateProfile({ email: "sam@example.com " })).toMatchObject({
      name: "Sam",
      email: "sam@example.com",
    });
  });

  it("links an account without changing the profile's own ID or details", async () => {
    await service.initialize();
    service.updateProfile({ email: "own@example.com" });
    const account = { id: "acc-1", email: "sam@x.test", name: "Samuel" };

    expect(service.linkAccount(account)).toMatchObject({
      id: "old-user",
      name: "Sam",
      email: "own@example.com",
      account: { id: "acc-1", email: "sam@x.test" },
    });
    // Another account on this computer uses the same local data
    expect(service.linkAccount({ ...account, id: "acc-2" })).toMatchObject({
      id: "old-user",
      account: { id: "acc-2" },
    });
    expect(storage.setCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("fills an empty email from the first account linked", async () => {
    await service.initialize();

    expect(
      service.linkAccount({ id: "acc-1", email: "sam@x.test", name: "" }).email
    ).toBe("sam@x.test");
  });

  it("keeps a picture as a data URL, within type and size limits", async () => {
    await service.initialize();

    expect(() => service.setAvatar(Buffer.from("x"), "image/svg+xml")).toThrow(
      /JPG, PNG, GIF, or WebP/
    );
    expect(() =>
      service.setAvatar(Buffer.alloc(2 * 1024 * 1024 + 1), "image/png")
    ).toThrow("Avatar must be under 2 MB.");
    expect(service.setAvatar(Buffer.from("hi"), "image/png").avatarUrl).toBe(
      "data:image/png;base64,aGk="
    );
    expect(service.removeAvatar().avatarUrl).toBeUndefined();
  });
});

describe("the user's own Zoho app details", () => {
  const encrypt = (text: string) => `enc:${text}`;
  const decrypt = (text: string) => text.slice(4);

  it("are kept encrypted and read back", () => {
    const kv = mapKeyValue();
    const apps = new TrackerApps(() => kv, encrypt, decrypt);

    apps.setZoho({ clientId: " id ", clientSecret: "secret" });

    expect(String(kv.get("app:zoho"))).toMatch(/^enc:/);
    expect(apps.getZoho()).toEqual({ clientId: "id", clientSecret: "secret" });
    apps.clearZoho();
    expect(apps.getZoho()).toBeNull();
  });

  it("need both the client ID and the secret", () => {
    const apps = new TrackerApps(() => mapKeyValue(), encrypt, decrypt);
    expect(() => apps.setZoho({ clientId: "id", clientSecret: "" })).toThrow(
      "Enter both the Zoho client ID and client secret."
    );
  });
});
