import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapKeyValue } from "../../../main/data/local-stores";
import { upgradeStoredCredentials } from "../../../main/data/upgrade-credentials";
import {
  decryptSecret,
  encryptSecret,
  isSecureStorageAvailable,
  SECURE_STORAGE_UNAVAILABLE,
} from "../../../main/utils/secret-box";

const os = vi.hoisted(() => ({ available: true, backend: "gnome_libsecret" }));

vi.mock("electron-store", () => ({ default: class {} }));
vi.mock("electron-log", () => ({ default: { warn: vi.fn() } }));
vi.mock("electron", () => ({
  app: { getPath: () => "/data/SnapFlow" },
  safeStorage: {
    isEncryptionAvailable: () => os.available,
    getSelectedStorageBackend: () => os.backend,
    encryptString: (text: string) => Buffer.from(`sealed ${text}`),
    decryptString: (data: Buffer) => data.toString().replace("sealed ", ""),
  },
}));

const realPlatform = process.platform;
const setPlatform = (value: string) =>
  Object.defineProperty(process, "platform", { value });

beforeEach(() => {
  os.available = true;
  os.backend = "gnome_libsecret";
});
afterEach(() => setPlatform(realPlatform));

/** A value as earlier versions wrote it on Linux without a keyring. */
function weakSecret(text: string): string {
  const key = crypto
    .createHash("sha256")
    .update("/data/SnapFlow")
    .update("snapflow-secure-config-v1")
    .digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return (
    "aes:" + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")
  );
}

describe("secret box", () => {
  it("returns what it encrypted", () => {
    const stored = encryptSecret("fake-token");

    expect(stored).not.toContain("fake-token");
    expect(decryptSecret(stored)).toBe("fake-token");
  });

  it("refuses with a plain message when secure storage is unavailable", () => {
    os.available = false;

    expect(() => encryptSecret("fake-token")).toThrow(
      SECURE_STORAGE_UNAVAILABLE
    );
  });

  it("does not count Linux's fixed-password backend as secure", () => {
    setPlatform("linux");
    expect(isSecureStorageAvailable()).toBe(true);

    os.backend = "basic_text";
    expect(isSecureStorageAvailable()).toBe(false);
  });
});

describe("credentials stored without secure storage", () => {
  it("are re-encrypted, leaving the others alone", () => {
    const good = encryptSecret("good");
    const kv = mapKeyValue(
      new Map([
        ["app:zoho", weakSecret("fake-app")],
        ["github-1", good],
      ])
    );

    upgradeStoredCredentials([kv]);

    expect(kv.get("app:zoho")).not.toMatch(/^aes:/);
    expect(decryptSecret(kv.get("app:zoho") as string)).toBe("fake-app");
    expect(kv.get("github-1")).toBe(good);
  });

  it("are deleted when they cannot be re-encrypted", () => {
    os.available = false;
    const kv = mapKeyValue(new Map([["github-1", weakSecret("fake-token")]]));

    upgradeStoredCredentials([kv]);

    expect(kv.keys()).toEqual([]);
  });
});
