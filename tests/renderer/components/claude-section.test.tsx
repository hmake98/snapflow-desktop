// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeSection } from "../../../renderer/components/settings/ClaudeSection";
import type { ClaudeStatus } from "../../../renderer/types";

const status = (patch: Partial<ClaudeStatus>): ClaudeStatus => ({
  state: "ready",
  message: "Claude Code 2.1.353 is ready.",
  action: null,
  path: "/Users/me/.local/bin/claude",
  foundBy: "known-location",
  version: "2.1.353",
  minimumVersion: "2.1.353",
  authMethod: "claude.ai",
  chosenPath: null,
  helpUrl: null,
  checkedAt: 0,
  ...patch,
});

const api = {
  getClaudeStatus: vi.fn(),
  chooseClaudePath: vi.fn(),
  findClaudeAutomatically: vi.fn(),
  openExternalUrl: vi.fn(async () => ({ success: true })),
};

let container: HTMLDivElement;
let root: Root;

async function render() {
  await act(async () => root.render(<ClaudeSection />));
}

function button(label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === label
  );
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

describe("the Claude Code settings section", () => {
  it("shows a ready Claude Code with its version and where it was found", async () => {
    api.getClaudeStatus.mockResolvedValue({ success: true, data: status({}) });
    await render();

    expect(api.getClaudeStatus).toHaveBeenCalledWith(false);
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Ready"
    );
    expect(container.textContent).toContain(
      "/Users/me/.local/bin/claude, found automatically"
    );
  });

  it("explains a missing install in words and links to the install guide", async () => {
    api.getClaudeStatus.mockResolvedValue({
      success: true,
      data: status({
        state: "missing",
        action: "install",
        path: null,
        version: null,
        message:
          "Claude Code is not installed, or SnapFlow cannot find it. Install it, then check again.",
        helpUrl: "https://code.claude.com/docs/en/setup",
      }),
    });
    await render();

    expect(container.textContent).toContain("Not found");
    expect(container.textContent).toContain("Install it, then check again.");
    await act(async () => button("How to install")!.click());
    expect(api.openExternalUrl).toHaveBeenCalledWith(
      "https://code.claude.com/docs/en/setup"
    );
  });

  it("checks again on request", async () => {
    api.getClaudeStatus
      .mockResolvedValueOnce({
        success: true,
        data: status({
          state: "signed-out",
          action: "sign-in",
          message: "Claude Code is installed but signed out.",
        }),
      })
      .mockResolvedValueOnce({ success: true, data: status({}) });
    await render();
    expect(container.textContent).toContain("Signed out");

    await act(async () => button("Check again")!.click());

    expect(api.getClaudeStatus).toHaveBeenLastCalledWith(true);
    expect(container.textContent).toContain("Ready");
  });

  it("offers to find Claude Code automatically again after a program was chosen", async () => {
    api.getClaudeStatus.mockResolvedValue({
      success: true,
      data: status({ chosenPath: "/opt/claude", foundBy: "setting" }),
    });
    api.findClaudeAutomatically.mockResolvedValue({
      success: true,
      data: status({}),
    });
    await render();

    await act(async () => button("Find automatically")!.click());

    expect(api.findClaudeAutomatically).toHaveBeenCalled();
    expect(button("Find automatically")).toBeUndefined();
  });

  it("shows the main process's refusal when agents are off", async () => {
    api.getClaudeStatus.mockResolvedValue({
      success: false,
      error: "Agents are turned off in this build.",
    });
    await render();

    expect(container.textContent).toContain(
      "Agents are turned off in this build."
    );
  });
});
