import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureScreenSettings,
  homeScreenSettings,
} from "../../../main/services/settings";

const saved = vi.hoisted(() => new Map<string, unknown>());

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

describe("captureScreenSettings", () => {
  beforeEach(() => saved.clear());

  it("has no default screen until one is chosen", () => {
    expect(captureScreenSettings.getDefaultScreenId()).toBeNull();
  });

  it("remembers the chosen screen, including ID zero", () => {
    captureScreenSettings.setDefaultScreenId(0);

    expect(captureScreenSettings.getDefaultScreenId()).toBe(0);
  });

  it("forgets the chosen screen when cleared", () => {
    captureScreenSettings.setDefaultScreenId(7);
    captureScreenSettings.clearDefaultScreenId();

    expect(captureScreenSettings.getDefaultScreenId()).toBeNull();
  });
});

describe("homeScreenSettings", () => {
  beforeEach(() => saved.clear());

  it("shows the newest snaps first by default", () => {
    expect(homeScreenSettings.get()).toMatchObject({
      sortBy: "date",
      sortOrder: "desc",
    });
  });

  it("fills in preferences missing from an older saved file", () => {
    saved.set("homeScreenPrefs", { viewMode: "list" });

    expect(homeScreenSettings.get()).toMatchObject({
      viewMode: "list",
      typeFilter: "all",
      statusFilter: "all",
      activeWorkspaceId: null,
    });
  });

  it("changes only the preferences in an update", () => {
    homeScreenSettings.update({ viewMode: "list" });

    const result = homeScreenSettings.update({ activeWorkspaceId: "ws-1" });

    expect(result).toMatchObject({
      viewMode: "list",
      activeWorkspaceId: "ws-1",
    });
    expect(homeScreenSettings.get()).toEqual(result);
  });
});
