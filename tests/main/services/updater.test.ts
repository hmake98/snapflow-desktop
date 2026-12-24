import { describe, expect, it, vi } from "vitest";
import { updaterService } from "../../../main/services/updater";

const autoUpdater = vi.hoisted(() => ({
  currentVersion: { version: "1.3.0" },
  checkForUpdates: vi.fn(),
  setFeedURL: vi.fn(),
  on: vi.fn(),
}));

vi.mock("electron-updater", () => ({ autoUpdater }));
vi.mock("electron-log", () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    transports: { file: {} },
  },
}));

updaterService.init();

describe("update check", () => {
  it.each([
    ["an older", false, "1.1.0", undefined],
    ["a newer", true, "1.4.0", "1.4.0"],
  ])(
    "reports %s latest release correctly",
    async (_, isUpdateAvailable, latest, offered) => {
      autoUpdater.checkForUpdates.mockResolvedValue({
        isUpdateAvailable,
        updateInfo: { version: latest },
      });

      expect(await updaterService.getUpdateStatus()).toEqual({
        updateAvailable: isUpdateAvailable,
        version: offered,
        currentVersion: "1.3.0",
        isMacOS: process.platform === "darwin",
      });
    }
  );
});
