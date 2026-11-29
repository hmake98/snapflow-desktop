import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeSavedAiKeys } from "../../../main/data/remove-ai-keys";

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

let userData: string;

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), "snapflow-ai-keys-"));
});

afterEach(() => {
  fs.rmSync(userData, { recursive: true, force: true });
});

describe("removeSavedAiKeys", () => {
  it("deletes the AI provider keys an earlier version saved", () => {
    const saved = path.join(userData, "snapflow-ai-settings.json");
    fs.writeFileSync(
      saved,
      JSON.stringify({ openaiApiKey: "sbx:encrypted", groqApiKey: "gsk_plain" })
    );
    const snaps = path.join(userData, "snapflow-snaps.json");
    fs.writeFileSync(snaps, "{}");

    removeSavedAiKeys(userData);

    expect(fs.existsSync(saved)).toBe(false);
    expect(fs.existsSync(snaps)).toBe(true);
  });

  it("does nothing when no AI keys were ever saved", () => {
    expect(() => removeSavedAiKeys(userData)).not.toThrow();
    expect(fs.readdirSync(userData)).toEqual([]);
  });
});
