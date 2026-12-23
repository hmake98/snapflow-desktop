// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileDropdown } from "../../../renderer/components/ui/ProfileDropdown";
import { useStore } from "../../../renderer/store/useStore";

const api = {
  signOut: vi.fn(),
  showNotification: vi.fn(),
};

let container: HTMLDivElement;
let root: Root;

function button(label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === label
  );
}

async function openMenu(status: "off" | "signed-in") {
  useStore.getState().setAccount({
    status,
    name: "Ada",
    email: status === "off" ? "" : "ada@example.com",
    resetReady: false,
  });
  await act(async () =>
    root.render(
      <ProfileDropdown user={{ name: "Ada" }} onSettings={() => {}} />
    )
  );
  await act(async () => container.querySelector("button")!.click());
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { api });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("sign out from the profile menu", () => {
  it("adds nothing when the build has no sign-in", async () => {
    await openMenu("off");

    expect(button("Settings")).toBeDefined();
    expect(button("Sign out")).toBeUndefined();
    expect(container.textContent).not.toMatch(/Signed in as/);
  });

  it("shows who is signed in and signs out", async () => {
    api.signOut.mockResolvedValue({ success: true });
    await openMenu("signed-in");

    expect(container.textContent).toContain("Signed in as ada@example.com");
    await act(async () => button("Sign out")!.click());
    expect(api.signOut).toHaveBeenCalledOnce();
    expect(api.showNotification).not.toHaveBeenCalled();
  });

  it("says so when sign-out fails, and allows another try", async () => {
    api.signOut.mockResolvedValue({ success: false, error: "Disk is full" });
    await openMenu("signed-in");

    await act(async () => button("Sign out")!.click());
    expect(api.showNotification).toHaveBeenCalledWith(
      "Could not sign out",
      "Disk is full"
    );
    expect(button("Sign out")!.disabled).toBe(false);
  });
});
