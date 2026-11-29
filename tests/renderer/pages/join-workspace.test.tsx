// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JoinWorkspacePage from "../../../renderer/pages/join-workspace";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  isReady: true,
  query: {},
}));

vi.mock("next/head", () => ({ default: () => null }));
vi.mock("next/router", () => ({ useRouter: () => router }));

const getUserTenant = vi.fn();
const logout = vi.fn();

let root: Root;

beforeEach(async () => {
  vi.resetAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { api: { getUserTenant, logout } });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<JoinWorkspacePage />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("leaving the join page", () => {
  it.each([
    ["the lookup fails", { success: false }, 0, "/home"],
    [
      "an organization is found",
      { success: true, data: { id: "tenant-1" } },
      0,
      "/home",
    ],
    ["there is no organization", { success: true, data: null }, 1, "/auth"],
  ])("goes on correctly when %s", async (_, result, signOuts, route) => {
    getUserTenant.mockResolvedValue(result);

    await act(async () => document.querySelector("button")!.click());

    expect(logout).toHaveBeenCalledTimes(signOuts);
    expect(router.push.mock.calls).toEqual([[route]]);
  });
});
