// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../../../renderer/pages/home";
import { useStore } from "../../../renderer/store/useStore";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/head", () => ({ default: () => null }));
vi.mock("next/router", () => ({
  useRouter: () => ({ push, pathname: "/home", query: {} }),
}));

const unavailable = async () => ({ success: false });
const setActiveWorkspace = vi.fn(unavailable);
const getOnboardingStatus = vi.fn();

const api: Record<string, unknown> = {
  setActiveWorkspace,
  getOnboardingStatus,
  getUser: async () => ({ success: true, data: { id: "user-1" } }),
  getUserWorkspaces: async () => ({
    success: true,
    data: [{ id: "ws-previous", name: "Previous", role: "admin" }],
  }),
  getActiveWorkspaceId: async () => ({ success: true, data: null }),
};

let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  useStore.getState().resetStore();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, {
    api: new Proxy(api, {
      get: (known, name: string) =>
        known[name] ?? (name.startsWith("on") ? () => () => {} : unavailable),
    }),
    ipc: { send: () => {}, on: () => () => {} },
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("home page load", () => {
  it("opens onboarding while it is unfinished", async () => {
    getOnboardingStatus.mockResolvedValue({
      success: true,
      data: { isComplete: false },
    });

    await act(async () => root.render(<HomePage />));

    expect(push).toHaveBeenCalledWith("/onboarding");
    expect(setActiveWorkspace).not.toHaveBeenCalled();
  });

  it("stays on Home when loading fails, as there is no sign-in to return to", async () => {
    getOnboardingStatus.mockRejectedValue(new Error("unavailable"));

    await act(async () => root.render(<HomePage />));

    expect(push).not.toHaveBeenCalled();
  });

  it("applies the local profile and workspace", async () => {
    getOnboardingStatus.mockResolvedValue({
      success: true,
      data: { isComplete: true },
    });

    await act(async () => root.render(<HomePage />));

    expect(useStore.getState().user).toEqual({ id: "user-1" });
    expect(setActiveWorkspace).toHaveBeenCalledWith("ws-previous");
  });
});
