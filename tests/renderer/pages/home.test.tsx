// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../../../renderer/pages/home";
import { useStore } from "../../../renderer/store/useStore";
import { signOut } from "../../../renderer/utils/sign-out";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/head", () => ({ default: () => null }));
vi.mock("next/router", () => ({
  useRouter: () => ({ push, pathname: "/home", query: {} }),
}));

const unavailable = async () => ({ success: false });
const logout = vi.fn(unavailable);
const setActiveWorkspace = vi.fn(unavailable);
const getOnboardingStatus = vi.fn();

const api: Record<string, unknown> = {
  logout,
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
  it.each([
    [
      "finishes",
      (finish: PromiseWithResolvers<unknown>) =>
        finish.resolve({ success: true, data: { isComplete: false } }),
    ],
    [
      "fails",
      (finish: PromiseWithResolvers<unknown>) =>
        finish.reject(new Error("unavailable")),
    ],
  ])("is discarded if it %s after sign-out", async (_, settle) => {
    const status = Promise.withResolvers<unknown>();
    getOnboardingStatus.mockReturnValue(status.promise);
    await act(async () => root.render(<HomePage />));

    await act(() => signOut());
    await act(async () => settle(status));

    expect(useStore.getState().user).toBeNull();
    expect(useStore.getState().activeWorkspace).toBeNull();
    expect(setActiveWorkspace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("applies the user and workspace while the account stays", async () => {
    getOnboardingStatus.mockResolvedValue({
      success: true,
      data: { isComplete: true },
    });

    await act(async () => root.render(<HomePage />));

    expect(useStore.getState().user).toEqual({ id: "user-1" });
    expect(setActiveWorkspace).toHaveBeenCalledWith("ws-previous");
  });
});
