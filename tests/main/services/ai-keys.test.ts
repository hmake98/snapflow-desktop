import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiService } from "../../../main/services/ai";

const saved = vi.hoisted(() => new Map<string, unknown>());
const keychain = vi.hoisted(() => ({ available: true }));

vi.mock("electron-store", () => ({
  default: class {
    get(key: string) {
      return saved.get(key);
    }
    set(key: string, value: unknown) {
      saved.set(key, value);
    }
  },
}));

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("../../../main/utils/secret-box", () => ({
  encryptSecret: (text: string) =>
    Buffer.from(text).toString("base64").split("").reverse().join(""),
  decryptSecret: (stored: string) => {
    if (!keychain.available) throw new Error("keychain locked");
    return Buffer.from(
      stored.split("").reverse().join(""),
      "base64"
    ).toString();
  },
}));

vi.mock("../../../main/utils/storage", () => ({
  storageManager: { isLibraryFile: () => true },
}));

const KEY = "sk-proj-abcdefghijklmnopqrstuvwxyz0123";

describe("AiService API keys", () => {
  beforeEach(() => {
    saved.clear();
    keychain.available = true;
  });

  it("never writes a key to the settings file in plain text", () => {
    const service = new AiService();
    service.setApiKey("openai", `  ${KEY}  `);

    const stored = String(saved.get("openaiApiKey"));
    expect(stored).not.toContain(KEY);
    expect(service.getStoredApiKey("openai")).toBe(KEY);
    expect(service.getActiveProvider()).toBe("openai");
  });

  it("encrypts a key an earlier version saved in plain text", () => {
    saved.set("groqApiKey", KEY);
    const service = new AiService();

    expect(service.getStoredApiKey("groq")).toBe(KEY);
    expect(String(saved.get("groqApiKey"))).not.toContain(KEY);
    expect(service.getStoredApiKey("groq")).toBe(KEY);
  });

  it("treats a key that cannot be decrypted as not configured", () => {
    const service = new AiService();
    service.setApiKey("gemini", KEY);
    keychain.available = false;

    expect(service.getStoredApiKey("gemini")).toBeNull();
    expect(service.isConfigured("gemini")).toBe(false);
  });

  it("clears the key when an empty one is saved", () => {
    const service = new AiService();
    service.setApiKey("anthropic", KEY);
    service.setApiKey("anthropic", "   ");

    expect(service.isConfigured("anthropic")).toBe(false);
    expect(service.getActiveProvider()).toBeNull();
  });

  it("rejects an unknown provider", () => {
    expect(() => new AiService().setApiKey("active" as never, KEY)).toThrow(
      /Unknown AI provider/
    );
  });

  it("does not reveal most of a short key when masking", () => {
    const service = new AiService();
    service.setApiKey("groq", "short-key-1");

    expect(service.getMaskedKey("groq")).toBe("…-1");
    service.setApiKey("openai", KEY);
    expect(service.getMaskedKey("openai")).toBe("sk-proj…0123");
  });
});
