import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiService } from "../../../main/services/ai";
import { clipboardService } from "../../../main/services/clipboard";
import { ConnectorService } from "../../../main/services/connectors";
import { syncService } from "../../../main/services/sync";
import { storageManager } from "../../../main/utils/storage";

const calls = vi.hoisted(() => ({
  ai: vi.fn(),
  cloudUpload: vi.fn(),
  githubUpload: vi.fn(),
  copy: vi.fn(),
  copyText: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (buf: Buffer) => buf.toString(),
  },
  clipboard: { write: calls.copy, writeText: calls.copyText },
  nativeImage: {
    createFromPath: () => ({
      isEmpty: () => false,
      toPNG: () => Buffer.from("image"),
    }),
  },
}));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("electron-store", () => ({
  default: class {
    data = new Map<string, unknown>();
    get(key: string) {
      return this.data.get(key);
    }
    set(key: string, value: unknown) {
      this.data.set(key, value);
    }
  },
}));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: calls.ai } };
  },
}));
vi.mock("axios", () => ({
  default: { get: vi.fn(), put: calls.githubUpload },
}));
vi.mock("../../../main/utils/supabase", () => ({
  getSupabase: () => ({
    storage: {
      from: () => ({
        upload: calls.cloudUpload,
        getPublicUrl: (url: string) => ({ data: { publicUrl: url } }),
      }),
    },
  }),
}));

let root: string;
let saved: string;
let other: string;

beforeEach(async () => {
  vi.clearAllMocks();
  calls.ai.mockResolvedValue({
    choices: [{ message: { content: '{"title":"Bug"}' } }],
  });
  calls.cloudUpload.mockResolvedValue({ error: null });
  calls.githubUpload.mockResolvedValue({
    data: { content: { download_url: "https://example.com/capture.png" } },
  });

  root = await fs.mkdtemp(path.join(os.tmpdir(), "snapflow-reads-"));
  storageManager.setBaseDir(path.join(root, "library"));
  saved = await storageManager.saveCapture(
    "SF-1",
    "capture.png",
    Buffer.from("capture")
  );
  other = path.join(root, "other.png");
  await fs.writeFile(other, "other");
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("AI descriptions", () => {
  const service = new AiService();

  beforeEach(() => {
    service.setApiKey("openai", "test-key");
    service.setActiveProvider("openai");
  });

  it("sends only session screenshots from the library", async () => {
    await service.generateSessionDescription({
      screenshotPaths: [other, saved],
      shortcuts: [],
      clickCount: 0,
      durationMs: 1000,
    });

    const sent = calls.ai.mock.calls[0][0].messages[0].content.filter(
      (part: { type: string }) => part.type === "image_url"
    );
    expect(sent).toEqual([
      {
        type: "image_url",
        image_url: {
          url: `data:image/png;base64,${Buffer.from("capture").toString("base64")}`,
        },
      },
    ]);
  });

  it("does not describe a file outside the library", async () => {
    await expect(
      service.generateScreenshotDescription({
        filePath: other,
        userNotes: "The save button does nothing at all",
      })
    ).rejects.toThrow("SnapFlow library");
    expect(calls.ai).not.toHaveBeenCalled();
  });

  it("reports a deleted screenshot as unavailable, not as a key problem", async () => {
    await fs.rm(saved);

    const error = await service
      .generateScreenshotDescription({
        filePath: saved,
        userNotes: "The save button does nothing at all",
      })
      .catch((err: unknown) => err);

    expect(AiService.friendlyError(error)).toBe(
      "Screenshot file unavailable — it may have been moved or deleted"
    );
  });
});

describe("cloud sync", () => {
  const upload = (filePath: string) =>
    (syncService as any).uploadFileToStorage(filePath, "user-a", "SF-1");

  it("uploads only files from the library", async () => {
    expect(await upload(other)).toBeNull();
    expect(calls.cloudUpload).not.toHaveBeenCalled();

    expect(await upload(saved)).toBe("user-a/SF-1/capture.png");
  });
});

describe("GitHub attachments", () => {
  const upload = (filePath: string) =>
    (new ConnectorService() as any).uploadScreenshotToGitHub(
      { config: { owner: "acme", repo: "app", accessToken: "token" } },
      filePath,
      7
    );

  it("uploads only files from the library", async () => {
    expect(await upload(other)).toBeNull();
    expect(calls.githubUpload).not.toHaveBeenCalled();

    expect(await upload(saved)).toBe("https://example.com/capture.png");
  });
});

describe("copying a bug report", () => {
  it("attaches an image from the library", () => {
    clipboardService.copyBugReport({ id: "1", title: "Bug", filePath: saved });

    expect(calls.copy).toHaveBeenCalledOnce();
  });

  it("copies only the text for a file outside the library", () => {
    clipboardService.copyBugReport({ id: "1", title: "Bug", filePath: other });

    expect(calls.copy).not.toHaveBeenCalled();
    expect(calls.copyText).toHaveBeenCalledWith("Bug: Bug");
  });
});
