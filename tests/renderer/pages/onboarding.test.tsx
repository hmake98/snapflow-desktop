// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OnboardingPage from "../../../renderer/pages/onboarding";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  isReady: true,
  query: {} as { mode?: string },
}));

vi.mock("next/head", () => ({ default: () => null }));
vi.mock("next/router", () => ({ useRouter: () => router }));

const getOnboardingStatus = vi.fn();
const api: Record<string, unknown> = { getOnboardingStatus };

let root: Root;

const render = () => act(async () => root.render(<OnboardingPage />));

beforeEach(() => {
  vi.resetAllMocks();
  router.query = {};
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, {
    api: new Proxy(api, {
      get: (known, name: string) =>
        known[name] ??
        (name.startsWith("on")
          ? () => () => {}
          : async () => ({ success: false })),
    }),
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("onboarding page", () => {
  it.each([
    ["an owner", undefined, "Welcome to SnapFlow"],
    ["an invited member", "member", "Almost ready"],
  ])(
    "shows %s only the error if the status is unavailable",
    async (_, mode, heading) => {
      router.query = { mode };
      getOnboardingStatus.mockResolvedValue({ success: false });

      await render();

      const text = document.body.textContent;
      expect(text).toContain(heading);
      expect(text).toContain("Failed to load onboarding status");
      expect(text).not.toContain("Create your organization");
      expect(text).not.toContain("Organization");
      expect(document.querySelectorAll("button, input")).toHaveLength(0);
    }
  );

  it("offers no step if the status request throws", async () => {
    getOnboardingStatus.mockRejectedValue(new Error("unavailable"));

    await render();

    expect(document.body.textContent).toContain("Failed to load onboarding");
    expect(document.querySelectorAll("button, input")).toHaveLength(0);
  });

  it("offers the step the status names", async () => {
    getOnboardingStatus.mockResolvedValue({
      success: true,
      data: { isComplete: false, currentStep: 1, userType: "owner" },
    });

    await render();

    expect(document.body.textContent).toContain("Create your organization");
  });

  it.each([
    ["owner", 1, "Step 1 of 4"],
    ["owner", 3, "Step 2 of 4"],
    ["owner", 4, "Step 3 of 4"],
    ["member", 4, "Step 1 of 2"],
  ])(
    "counts the steps shown to an %s at step %i",
    async (userType, currentStep, count) => {
      getOnboardingStatus.mockResolvedValue({
        success: true,
        data: { isComplete: false, currentStep, userType },
      });

      await render();

      expect(document.body.textContent).toContain(count);
    }
  );
});
