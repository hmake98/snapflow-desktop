// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpdatesSection } from "../../../renderer/components/settings/UpdatesSection";

let emit: (status: { event: string; data: unknown }) => void;
const openExternalUrl = vi.fn();

let root: Root;

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, {
    api: {
      onUpdateStatus: (listener: typeof emit) => {
        emit = listener;
        return () => {};
      },
      openExternalUrl,
    },
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<UpdatesSection />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("software updates on macOS", () => {
  it("offers a download instead of waiting on one", async () => {
    await act(async () => {
      emit({
        event: "update-available",
        data: { version: "1.4.0", isMacOS: true },
      });
      vi.advanceTimersByTime(5000);
    });

    expect(document.body.textContent).not.toContain("Downloading");
    const link = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Download it from GitHub"
    );
    await act(async () => link.click());
    expect(openExternalUrl).toHaveBeenCalledWith(
      "https://github.com/hmake98/snapflow-desktop/releases/latest"
    );
  });
});
