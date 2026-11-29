// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AnnotateSessionPage from "../../../renderer/pages/annotate-session";

vi.mock("next/head", () => ({ default: () => null }));
vi.mock("next/router", () => ({ useRouter: () => ({ push: vi.fn() }) }));

function keypress(key: string, timestamp: number) {
  return { id: `e${timestamp}`, type: "keypress", timestamp, data: { key } };
}

const session = {
  id: "session-1",
  start_time: 0,
  end_time: 5000,
  events: [keypress("Q", 1000), keypress("Z", 1100), keypress("Enter", 1200)],
  screenshots: [],
  timeline: [],
};

const api = {
  isMaximized: vi.fn(async () => true),
  maximizeWindow: vi.fn(async () => {}),
  getPendingSession: vi.fn(async () => ({ success: true, data: session })),
  readImageFile: vi.fn(),
};

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { api });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<AnnotateSessionPage />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("session review", () => {
  it("opens the session for review", () => {
    expect(container.textContent).toContain("Review Session");
  });

  it("shows no typed text in the activity list", () => {
    expect(container.textContent).not.toMatch(/Typed text|qz/);
  });

  it("keeps a hand-written description", async () => {
    const textarea = container.querySelector("textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      ).set.call(textarea, "Checked the sign-in button");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(textarea.value).toBe("Checked the sign-in button");
  });
});
