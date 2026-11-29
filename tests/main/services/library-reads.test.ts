import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clipboardService } from "../../../main/services/clipboard";
import { ConnectorService } from "../../../main/services/connectors";
import { storageManager } from "../../../main/utils/storage";

const calls = vi.hoisted(() => ({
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
  ClipboardItem: class {},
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
vi.mock("axios", () => ({
  default: { get: vi.fn(), put: calls.githubUpload },
}));
let root: string;
let saved: string;
let other: string;

beforeEach(async () => {
  vi.clearAllMocks();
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
  it("attaches an image from the library", async () => {
    await clipboardService.copyBugReport({
      id: "1",
      title: "Bug",
      filePath: saved,
    });

    expect(calls.copy).toHaveBeenCalledOnce();
  });

  it("copies only the text for a file outside the library", async () => {
    await clipboardService.copyBugReport({
      id: "1",
      title: "Bug",
      filePath: other,
    });

    expect(calls.copy).not.toHaveBeenCalled();
    expect(calls.copyText).toHaveBeenCalledWith("Bug: Bug");
  });
});
