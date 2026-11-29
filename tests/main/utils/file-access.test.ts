import fs from "fs/promises";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  libraryFileFromUrl,
  readLibraryFileAsDataUrl,
} from "../../../main/utils/file-access";
import { storageManager } from "../../../main/utils/storage";

vi.mock("electron", () => ({ app: { getPath: vi.fn() } }));

let root: string;
let saved: string;
let other: string;

const appUrl = (filePath: string) =>
  `snapflow://${pathToFileURL(filePath).pathname}`;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "snapflow-access-"));
  storageManager.setBaseDir(path.join(root, "library"));
  saved = await storageManager.saveCapture(
    "SF-1",
    "capture one.jpg",
    Buffer.from("capture")
  );
  other = path.join(root, "other.png");
  await fs.writeFile(other, "other");
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("showing a file in the app window", () => {
  it("returns a library file as a data URL", () => {
    expect(readLibraryFileAsDataUrl(saved)).toBe(
      `data:image/jpeg;base64,${Buffer.from("capture").toString("base64")}`
    );
  });

  it("does not read a file outside the library", () => {
    expect(() => readLibraryFileAsDataUrl(other)).toThrow("SnapFlow library");
  });
});

describe("snapflow:// file URLs", () => {
  // The handler is given POSIX-style paths; drive letters are not covered.
  it.skipIf(process.platform === "win32")("resolves a library file", () => {
    expect(libraryFileFromUrl(appUrl(saved))).toBe(saved);
  });

  it("resolves nothing outside the library", () => {
    expect(libraryFileFromUrl(appUrl(other))).toBeNull();
    expect(
      libraryFileFromUrl(
        `${appUrl(path.join(root, "library"))}/%2e%2e/other.png`
      )
    ).toBeNull();
  });
});
