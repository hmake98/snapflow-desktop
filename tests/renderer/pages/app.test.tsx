// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyApp from "../../../renderer/pages/_app";

const router = vi.hoisted(() => ({
  push: vi.fn(async () => true),
  pathname: "/home",
  isReady: true,
}));

vi.mock("next/router", () => ({ useRouter: () => router }));

const getOnboardingStatus = vi.fn();
const api: Record<string, unknown> = {
  getOnboardingStatus,
  isSessionInitialized: async () => ({ success: true, data: true }),
  getUser: async () => ({ success: true, data: { id: "user-1" } }),
};

let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, {
    api: new Proxy(api, {
      get: (known, name: string) =>
        known[name] ??
        (name.startsWith("on")
          ? () => () => {}
          : async () => ({ success: false })),
    }),
    ipc: { send: () => {} },
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("launch check", () => {
  it.each([
    ["unfinished", false, [["/onboarding"]]],
    ["finished", true, []],
  ])(
    "shows the page when onboarding is %s",
    async (_, isComplete, redirects) => {
      getOnboardingStatus.mockResolvedValue({
        success: true,
        data: { isComplete },
      });
      const Page = () => <p>Page content</p>;

      await act(async () =>
        root.render(<MyApp {...({ Component: Page, pageProps: {} } as any)} />)
      );

      expect(router.push.mock.calls).toEqual(redirects);
      expect(document.body.textContent).toContain("Page content");
    }
  );
});
