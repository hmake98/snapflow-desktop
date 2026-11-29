// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../../../renderer/pages/home";
import { useStore } from "../../../renderer/store/useStore";

vi.mock("next/head", () => ({ default: () => null }));
vi.mock("next/router", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../../../renderer/components/layout", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const user = { id: "user-1" };
const workspace = { id: "workspace-1", name: "Team" };
const trackerLinks = [
  { platform: "zoho", externalId: "9", connectorId: "connector-1" },
];
const snap = {
  id: "SF-1",
  title: "Broken button",
  type: "screenshot",
  timestamp: 0,
  filePath: "",
  tags: [],
  syncedTo: trackerLinks,
};

const ok = (data?: unknown) => vi.fn(async () => ({ success: true, data }));

const api = {
  getUser: ok(user),
  getOnboardingStatus: ok({ isComplete: true }),
  getUserWorkspaces: ok([workspace]),
  getHomePrefs: ok(),
  setHomePrefs: ok(),
  getFeatureFlags: vi.fn(async () => ({ zoho: true })),
  listIssues: ok([snap]),
  listConnectors: ok([]),
  syncFromCloud: ok({ syncedCount: 0 }),
  onAutoSyncCompleted: vi.fn(() => () => {}),
  readImageFile: ok(),
  showNotification: vi.fn(),
  deleteIssue: ok({ trackerLinks }),
  getPendingSession: ok(null),
};

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { api });
  useStore.setState({
    user: user as never,
    activeWorkspace: workspace as never,
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<HomePage />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function dialogText() {
  return document.querySelector('[role="dialog"]')?.textContent;
}

function expectLostScreenshotsWarning() {
  expect(dialogText()).toMatch(/files from SnapFlow cloud storage/);
  expect(dialogText()).toMatch(
    /screenshots embedded in GitHub or Zoho items .* will stop loading and cannot be restored, even if the tracker item is kept/
  );
}

describe("deleting a synced snap from the home page", () => {
  it("warns about embedded screenshots before and after the delete", async () => {
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[title="Delete"]').click()
    );

    expectLostScreenshotsWarning();
    expect(api.deleteIssue).not.toHaveBeenCalled();

    const confirm = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')
    ).find((element) => element.textContent?.trim() === "Delete");
    await act(async () => confirm.click());

    expect(api.deleteIssue).toHaveBeenCalledWith("SF-1");
    expect(dialogText()).toContain("Keep in tracker");
    expectLostScreenshotsWarning();
  });
});
