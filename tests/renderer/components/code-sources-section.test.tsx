// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeSourcesSection } from "../../../renderer/components/settings/CodeSourcesSection";
import { useStore } from "../../../renderer/store/useStore";
import type {
  CodeSourceProgress,
  CodeSourceView,
  Workspace,
} from "../../../renderer/types";

const source = (patch: Partial<CodeSourceView> = {}): CodeSourceView => ({
  id: "s1",
  workspaceId: "ws",
  kind: "folder",
  name: "shop",
  path: "/Users/me/shop",
  role: "other",
  git: true,
  language: "TypeScript",
  packageManager: "npm",
  commands: { lint: "npm run lint", test: "npm run test" },
  guides: ["CLAUDE.md"],
  setup: { state: "ready", finishedAt: "2026-12-21T00:00:00.000Z" },
  index: { state: "none" },
  createdAt: "",
  updatedAt: "",
  delivery: "patch",
  runningStep: null,
  ...patch,
});

let report: (progress: CodeSourceProgress) => void;
const api = {
  listCodeSources: vi.fn(),
  addCodeFolder: vi.fn(),
  updateCodeSource: vi.fn(),
  removeCodeSource: vi.fn(),
  setUpCodeSource: vi.fn(),
  refreshCodeSource: vi.fn(),
  onCodeSourceProgress: vi.fn((callback: typeof report) => {
    report = callback;
    return () => {};
  }),
};

let container: HTMLDivElement;
let root: Root;

const shows = (...sources: CodeSourceView[]) =>
  api.listCodeSources.mockResolvedValue({ success: true, data: sources });

async function render() {
  await act(async () => root.render(<CodeSourcesSection />));
}

/** Dialogs render outside the container, so look in the whole page. */
function button(label: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === label
  );
  if (!found) throw new Error(`No "${label}" button`);
  return found;
}
const click = (label: string) => act(async () => button(label).click());

async function type(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { api });
  useStore.setState({ activeWorkspace: { id: "ws" } as Workspace });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("the code sources settings list", () => {
  it("adds a folder and follows its setup", async () => {
    shows();
    await render();
    expect(container.textContent).toContain("No folders in this workspace yet");

    api.addCodeFolder.mockResolvedValue({ success: true, data: source() });
    shows(source({ setup: undefined, runningStep: "check" }));
    await click("Add folder…");
    expect(api.addCodeFolder).toHaveBeenCalledWith("ws");
    expect(container.textContent).toContain("Checking the folder…");

    await act(async () =>
      report({
        sourceId: "s1",
        workspaceId: "ws",
        state: "running",
        step: "detect",
      })
    );
    expect(container.textContent).toContain("Finding the language");

    shows(source());
    await act(async () =>
      report({
        sourceId: "s1",
        workspaceId: "ws",
        state: "ready",
        step: "read",
      })
    );
    for (const text of ["TypeScript", "npm run test", "CLAUDE.md", "patch"]) {
      expect(container.textContent).toContain(text);
    }
  });

  it("shows why a folder was refused", async () => {
    shows();
    await render();
    api.addCodeFolder.mockResolvedValue({
      success: false,
      error: "This is the top of a drive.",
    });
    await click("Add folder…");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "This is the top of a drive."
    );
  });

  it("explains a folder without git and one that failed", async () => {
    shows(
      source({ git: false, delivery: "analysis-only" }),
      source({
        id: "s2",
        name: "gone",
        setup: {
          state: "error",
          error: "SnapFlow cannot find this folder.",
          finishedAt: "",
        },
      })
    );
    await render();
    expect(container.textContent).toContain("Analysis only");
    expect(container.textContent).toContain("cannot find this folder");

    api.refreshCodeSource.mockResolvedValue({ success: false, error: "x" });
    await click("Try again: gone");
    expect(api.refreshCodeSource).toHaveBeenCalledWith("ws", "s2");
  });

  it("saves only what was edited", async () => {
    shows(source());
    await render();
    await click("Edit: shop");
    await type("source-command-test", "npm test -- --run");
    await type("source-command-lint", "");
    api.updateCodeSource.mockResolvedValue({ success: true, data: source() });
    await click("Save");
    expect(api.updateCodeSource).toHaveBeenCalledWith("ws", "s1", {
      commands: { test: "npm test -- --run", lint: "" },
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("removes a folder only after confirmation, saying it stays on disk", async () => {
    shows(source());
    await render();
    await click("Remove: shop");
    expect(document.body.textContent).toContain("stay on your computer");
    expect(api.removeCodeSource).not.toHaveBeenCalled();

    api.removeCodeSource.mockResolvedValue({ success: true });
    shows();
    await click("Remove");
    expect(api.removeCodeSource).toHaveBeenCalledWith("ws", "s1");
    expect(container.textContent).toContain("No folders in this workspace yet");
  });
});
