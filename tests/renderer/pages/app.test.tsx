// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyApp from "../../../renderer/pages/_app";
import { useFeatureFlags } from "../../../renderer/hooks/useFeatureFlags";
import { useStore } from "../../../renderer/store/useStore";

const router = vi.hoisted(() => ({
  push: vi.fn(async (_route: string) => true),
  replace: vi.fn(async (_route: string) => true),
  pathname: "/home",
  isReady: true,
}));

vi.mock("next/router", () => ({ useRouter: () => router }));

const getOnboardingStatus = vi.fn();
const getAccount = vi.fn();
const getFeatureFlags = vi.fn();
let accountChanged: (account: unknown) => void = () => {};
const api: Record<string, unknown> = {
  getOnboardingStatus,
  getAccount,
  getFeatureFlags,
  onAccountChanged: (callback: typeof accountChanged) => {
    accountChanged = callback;
    return () => {};
  },
  isSessionInitialized: async () => ({ success: true, data: true }),
  getUser: async () => ({ success: true, data: { id: "user-1" } }),
};

let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  router.pathname = "/home";
  useStore.setState({ account: null });
  getAccount.mockResolvedValue({ success: true, data: { status: "off" } });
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

describe("sign-in comes first", () => {
  const Page = () => <p>Page content</p>;
  const render = () =>
    act(async () =>
      root.render(<MyApp {...({ Component: Page, pageProps: {} } as any)} />)
    );
  const text = () => document.body.textContent;

  beforeEach(() =>
    getOnboardingStatus.mockResolvedValue({
      success: true,
      data: { isComplete: true },
    })
  );

  it.each(["signed-out", "unverified"])(
    "hides every page while %s",
    async (status) => {
      getAccount.mockResolvedValue({ success: true, data: { status } });

      await render();

      expect(router.replace).toHaveBeenCalledWith("/sign-in");
      expect(router.push).not.toHaveBeenCalled();
      expect(text()).not.toContain("Page content");
    }
  );

  it("continues to onboarding after a first sign-in", async () => {
    router.pathname = "/sign-in";
    getAccount.mockResolvedValue({
      success: true,
      data: { status: "signed-out" },
    });
    getOnboardingStatus.mockResolvedValue({
      success: true,
      data: { isComplete: false },
    });
    await render();
    expect(router.push).not.toHaveBeenCalled();

    const signedIn = { status: "signed-in" };
    getAccount.mockResolvedValue({ success: true, data: signedIn });
    await act(async () => accountChanged(signedIn));

    expect(router.push.mock.calls).toEqual([["/onboarding"]]);
  });

  it("continues Home when onboarding is already done", async () => {
    router.pathname = "/sign-in";
    getAccount.mockResolvedValue({
      success: true,
      data: { status: "signed-in" },
    });

    await render();

    expect(router.push.mock.calls).toEqual([["/home"]]);
  });

  it("asks main for the feature flags again when the account changes", async () => {
    const signedIn = { status: "signed-in" };
    getAccount.mockResolvedValue({ success: true, data: signedIn });
    getFeatureFlags.mockResolvedValue({ zoho: true });
    const Flags = () => <p>Zoho set up: {String(useFeatureFlags().zoho)}</p>;
    await act(async () =>
      root.render(<MyApp {...({ Component: Flags, pageProps: {} } as any)} />)
    );
    expect(text()).toContain("Zoho set up: true");

    getFeatureFlags.mockResolvedValue({ zoho: false });
    await act(async () => accountChanged({ status: "signed-out" }));
    await act(async () => accountChanged(signedIn));

    expect(text()).toContain("Zoho set up: false");
  });

  it("leaves the page when the user signs out", async () => {
    getAccount.mockResolvedValue({
      success: true,
      data: { status: "signed-in" },
    });
    await render();
    expect(text()).toContain("Page content");

    await act(async () => accountChanged({ status: "signed-out" }));

    expect(router.replace).toHaveBeenCalledWith("/sign-in");
    expect(text()).not.toContain("Page content");
  });
});
