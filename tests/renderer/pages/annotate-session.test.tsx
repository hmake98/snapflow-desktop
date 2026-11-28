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
  aiIsConfigured: vi.fn(async () => ({ success: true, data: true })),
  aiGenerateDescription: vi.fn(async (_params: Record<string, unknown>) => ({
    success: false,
    error: "unavailable",
  })),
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

function button(label: string) {
  return Array.from(container.querySelectorAll("button")).find(
    (element) => element.textContent?.trim() === label
  );
}

describe("session review", () => {
  it("does not ask the AI provider for anything on opening", () => {
    expect(container.textContent).toContain("Review Session");
    expect(api.aiGenerateDescription).not.toHaveBeenCalled();
  });

  it("generates a description when asked, without typed text", async () => {
    await act(async () => button("Generate with AI").click());

    expect(api.aiGenerateDescription).toHaveBeenCalledTimes(1);
    const params = api.aiGenerateDescription.mock.calls[0][0];
    expect(params).not.toHaveProperty("typedTexts");
    expect(params.shortcuts).toEqual(["Enter"]);
    expect(params.timeline).not.toMatch(/typed|qz/i);
  });

  it("shows no typed text in the activity list", () => {
    expect(container.textContent).not.toMatch(/Typed text|qz/);
  });

  it("does not label a hand-written description as generated", async () => {
    const textarea = container.querySelector("textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      ).set.call(textarea, "Checked the sign-in button");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(textarea.value).toBe("Checked the sign-in button");
    expect(container.textContent).not.toContain("AI-generated");
    expect(button("Generate with AI")).toBeDefined();
  });
});
