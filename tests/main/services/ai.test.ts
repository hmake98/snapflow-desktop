import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiService, type Provider } from "../../../main/services/ai";

const saved = vi.hoisted(() => new Map<string, unknown>());
const create = vi.hoisted(() => vi.fn());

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

vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create } };
  },
}));

vi.mock("fs", () => ({
  default: { readFileSync: () => Buffer.from("image") },
}));

vi.mock("../../../main/utils/secret-box", () => ({
  encryptSecret: (text: string) => `enc(${text})`,
  decryptSecret: (text: string) => text.slice(4, -1),
}));

vi.mock("../../../main/utils/storage", () => ({
  storageManager: { isLibraryFile: () => true },
}));

const session = {
  screenshotPaths: ["1.png", "2.png", "3.png", "4.png", "5.png"],
  typedTexts: [],
  shortcuts: [],
  clickCount: 0,
  durationMs: 1000,
};

async function requestFor(provider: Provider) {
  const service = new AiService();
  service.setApiKey(provider, "test-key");
  service.setActiveProvider(provider);
  await service.generateSessionDescription(session);
  return create.mock.calls[0][0];
}

const imageCount = (request: any) =>
  request.messages[0].content.filter((part: any) => part.type === "image_url")
    .length;

describe("AiService session descriptions", () => {
  beforeEach(() => {
    saved.clear();
    create.mockReset();
    create.mockResolvedValue({
      choices: [{ message: { content: '{"title":"Bug"}' } }],
    });
  });

  it("asks Groq for a current vision model within its image limit", async () => {
    const request = await requestFor("groq");

    expect(request.model).toBe("qwen/qwen3.8-27b");
    expect(request.reasoning_effort).toBe("none");
    expect(imageCount(request)).toBe(3);
  });

  it("asks Gemini for a current model with room to think and answer", async () => {
    const request = await requestFor("gemini");

    expect(request.model).toBe("gemini-3.8-flash");
    expect(request.reasoning_effort).toBe("low");
    expect(request.max_tokens).toBeGreaterThan(600);
    expect(imageCount(request)).toBe(5);
  });
});

describe("AiService screenshot descriptions", () => {
  const notes = "The save button does nothing when clicked twice.";

  beforeEach(() => {
    saved.clear();
    create.mockReset();
    create.mockResolvedValue({ choices: [{ message: { content: "Report" } }] });
  });

  function serviceFor(provider: Provider) {
    const service = new AiService();
    service.setApiKey(provider, "test-key");
    service.setActiveProvider(provider);
    return service;
  }

  it("refuses a screenshot that is a link rather than an inline image", async () => {
    for (const dataUrl of [
      "https://example.com/image.png",
      "data:text/html;base64,PGgxPg==",
      "data:image/png;base64,not base64!",
    ]) {
      await expect(
        serviceFor("openai").generateScreenshotDescription({
          dataUrl,
          userNotes: notes,
        })
      ).rejects.toThrow("not a PNG, JPEG, GIF or WebP image");
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("sends an inline image as given", async () => {
    const dataUrl = "data:image/jpeg;base64,aW1hZ2U=";

    await serviceFor("openai").generateScreenshotDescription({
      dataUrl,
      userNotes: notes,
    });

    const [part] = create.mock.calls[0][0].messages[0].content;
    expect(part.image_url.url).toBe(dataUrl);
  });
});
