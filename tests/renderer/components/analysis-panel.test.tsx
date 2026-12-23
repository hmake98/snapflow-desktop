// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnalysisPanel } from "../../../renderer/components/agents/AnalysisPanel";
import type { AnalysisRecord } from "../../../renderer/types";

const record: AnalysisRecord = {
  id: "a1",
  snapId: "SF-1",
  workspaceId: "ws-1",
  createdAt: "2026-12-22T10:00:00.000Z",
  model: "haiku",
  result: {
    title: "Checkout total does not update",
    summary: "The total stays the same. A reload fixes it.",
    observed: "Total shows $42.",
    expected: "unknown",
    stepsToReproduce: ["Remove an item"],
    causes: [
      {
        description: "The total is not recalculated.",
        confidence: "medium",
        guess: false,
        evidence: [
          {
            kind: "frame",
            ref: "frame-02.png",
            label: "Frame 2 of 3",
            frameIndex: 1,
            found: true,
          },
          {
            kind: "console",
            ref: "console-9",
            label: "console-9",
            found: false,
          },
        ],
      },
      { description: "Caching.", confidence: "low", guess: true, evidence: [] },
    ],
    affectedSources: [],
    severity: "medium",
    missing: [
      "Console errors were not captured; that does not mean there were none.",
    ],
    questions: [],
    suspiciousContent: true,
  },
};

const api = {
  listAnalyses: vi.fn(),
  analyzeSnap: vi.fn(),
  cancelAnalysis: vi.fn(),
  updateIssue: vi.fn(),
};

let container: HTMLDivElement;
let root: Root;

function history(records: AnalysisRecord[] = [], running = false) {
  return { success: true, data: { records, running } };
}

function button(label: string) {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label
  );
}

async function render(
  props: Partial<React.ComponentProps<typeof AnalysisPanel>> = {}
) {
  await act(async () =>
    root.render(<AnalysisPanel snapId="SF-1" workspaceId="ws-1" {...props} />)
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { api });
  api.listAnalyses.mockResolvedValue(history());
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("the analysis on a Snap", () => {
  it("sends nothing until the user presses Analyse", async () => {
    await render();

    expect(api.analyzeSnap).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "Nothing is sent until you press Analyse"
    );
  });

  it("shows the result with evidence links, and leaves the Snap's text alone", async () => {
    const onShowFrame = vi.fn();
    api.analyzeSnap.mockResolvedValue({
      success: true,
      data: { status: "done", record },
    });
    await render({ onShowFrame });

    await act(async () => button("Analyse")!.click());

    expect(api.analyzeSnap).toHaveBeenCalledWith("SF-1", "ws-1");
    expect(container.textContent).toContain("Checkout total does not update");
    expect(container.textContent).toContain("console-9 (not in this Snap)");
    expect(container.textContent).toContain(
      "Guess: no evidence in this Snap backs it"
    );
    expect(container.textContent).toContain(
      "looked like instructions to an AI"
    );
    expect(container.textContent).toContain("Console errors were not captured");

    await act(async () => button("Show frame 2 of 3")!.click());
    expect(onShowFrame).toHaveBeenCalledWith(1);
    expect(api.updateIssue).not.toHaveBeenCalled();
    expect(button("Analyse again")).toBeDefined();
  });

  it("shows earlier results when it opens", async () => {
    api.listAnalyses.mockResolvedValue(history([record]));
    await render();

    expect(api.listAnalyses).toHaveBeenCalledWith("SF-1", "ws-1");
    expect(container.textContent).toContain("Checkout total does not update");
  });

  it("shows the runtime's message", async () => {
    api.analyzeSnap.mockResolvedValue({
      success: true,
      data: {
        status: "failed",
        reason: "signed-out",
        message:
          "Claude Code is signed out. Sign in to Claude Code, then try again.",
        action: "sign-in",
      },
    });
    await render();

    await act(async () => button("Analyse")!.click());

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Claude Code is signed out."
    );
  });

  it("offers Stop while it runs", async () => {
    let finish!: (value: unknown) => void;
    api.analyzeSnap.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    );
    await render();

    await act(async () => button("Analyse")!.click());
    await act(async () => button("Stop")!.click());
    expect(api.cancelAnalysis).toHaveBeenCalledWith("SF-1", "ws-1");

    await act(async () =>
      finish({
        success: true,
        data: {
          status: "failed",
          reason: "cancelled",
          message: "Stopped before it finished.",
          action: "retry",
        },
      })
    );
    expect(button("Analyse")).toBeDefined();
  });

  it("shows Stop, then the result, for a run started before it opened", async () => {
    vi.useFakeTimers();
    api.listAnalyses
      .mockResolvedValueOnce(history([], true))
      .mockResolvedValue(history([record]));
    await render();

    expect(button("Stop")).toBeDefined();
    await act(async () => vi.advanceTimersByTimeAsync(1000));

    expect(container.textContent).toContain("Checkout total does not update");
    expect(button("Analyse again")).toBeDefined();
    expect(api.analyzeSnap).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
