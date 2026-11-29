// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnsavedSessionBanner } from "../../../renderer/components/ui/UnsavedSessionBanner";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/router", () => ({ useRouter: () => ({ push }) }));

const api = {
  getPendingSession: vi.fn(),
  discardSession: vi.fn(async () => ({ success: true })),
};

let container: HTMLDivElement;
let root: Root;

async function render() {
  await act(async () => root.render(<UnsavedSessionBanner />));
}

function button(label: string): HTMLButtonElement {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === label
  )!;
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

describe("the unsaved session notice", () => {
  it("shows nothing when no session is waiting", async () => {
    api.getPendingSession.mockResolvedValue({ success: true, data: null });
    await render();

    expect(container.textContent).toBe("");
  });

  it("offers to review a session left unsaved", async () => {
    api.getPendingSession.mockResolvedValue({
      success: true,
      data: { start_time: 0 },
    });
    await render();

    expect(container.textContent).toMatch(/was not saved/);
    await act(async () => button("Review").click());
    expect(push).toHaveBeenCalledWith("/annotate-session");
  });

  it("removes the session when discarded", async () => {
    api.getPendingSession.mockResolvedValue({
      success: true,
      data: { start_time: 0 },
    });
    await render();

    await act(async () => button("Discard").click());

    expect(api.discardSession).toHaveBeenCalled();
    expect(container.textContent).toBe("");
  });
});
