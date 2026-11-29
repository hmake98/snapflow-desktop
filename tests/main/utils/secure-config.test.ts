import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => new Map<string, string>());
const app = vi.hoisted(() => ({
  isPackaged: true,
  getPath: () => "/user-data",
}));

vi.mock("electron", () => ({
  app,
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(`enc:${text}`),
    decryptString: (buf: Buffer) => buf.toString().replace(/^enc:/, ""),
  },
}));

vi.mock("electron-store", () => ({
  default: class {
    get(key: string) {
      return saved.get(key);
    }
    set(key: string, value: string) {
      saved.set(key, value);
    }
    delete(key: string) {
      saved.delete(key);
    }
  },
}));

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const KEYS = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "ZOHO_CLIENT_ID",
  "ZOHO_CLIENT_SECRET",
];

const release = {
  SUPABASE_URL: "https://new.example",
  SUPABASE_ANON_KEY: "anon-new",
  GITHUB_CLIENT_ID: "gh-id-new",
  GITHUB_CLIENT_SECRET: "gh-secret-new",
};

let resources: string;
const bootstrapPath = () => path.join(resources, "app-bootstrap.json");
const writeBootstrap = (values: Record<string, string>) =>
  fs.writeFileSync(bootstrapPath(), JSON.stringify(values));

async function initialize() {
  vi.resetModules();
  const { secureConfig } = await import("../../../main/utils/secure-config");
  await secureConfig.initialize();
}

describe("secureConfig in a packaged app", () => {
  beforeEach(() => {
    saved.clear();
    for (const key of KEYS) delete process.env[key];
    resources = fs.mkdtempSync(path.join(os.tmpdir(), "snapflow-res-"));
    (process as any).resourcesPath = resources;
  });

  afterEach(() => {
    fs.rmSync(resources, { recursive: true, force: true });
  });

  it("uses keys from a bootstrap file shipped with an update over stored ones", async () => {
    writeBootstrap({
      SUPABASE_URL: "https://old.example",
      SUPABASE_ANON_KEY: "anon-old",
      GITHUB_CLIENT_ID: "gh-id-old",
      GITHUB_CLIENT_SECRET: "gh-secret-old",
      SUPABASE_SERVICE_ROLE_KEY: "service-old",
    });
    await initialize();
    expect(process.env.SUPABASE_ANON_KEY).toBe("anon-old");
    expect(fs.existsSync(bootstrapPath())).toBe(false);

    writeBootstrap(release);
    await initialize();

    expect(process.env.SUPABASE_URL).toBe("https://new.example");
    expect(process.env.SUPABASE_ANON_KEY).toBe("anon-new");
    expect(fs.existsSync(bootstrapPath())).toBe(false);
  });

  it("keeps using stored keys when no bootstrap file is present", async () => {
    writeBootstrap(release);
    await initialize();
    for (const key of KEYS) delete process.env[key];

    await initialize();

    expect(process.env.GITHUB_CLIENT_SECRET).toBe("gh-secret-new");
  });

  it("never loads the service-role key", async () => {
    saved.set("SUPABASE_SERVICE_ROLE_KEY", "enc:service-old");
    writeBootstrap({ ...release, SUPABASE_SERVICE_ROLE_KEY: "service-new" });

    await initialize();

    expect(process.env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(saved.has("SUPABASE_SERVICE_ROLE_KEY")).toBe(false);
    expect(process.env.SUPABASE_ANON_KEY).toBe("anon-new");
  });
});
