import { describe, expect, it, vi } from "vitest";
import {
  subscribeToCaptures,
  type Capture,
} from "../../../renderer/utils/capture-inbox";

function source(pending?: Capture) {
  let listener: ((capture: Capture) => void) | null = null;
  return {
    onScreenshotCaptured: (callback: (capture: Capture) => void) => {
      listener = callback;
      return () => {
        listener = null;
      };
    },
    getPendingScreenshot: async () => ({ success: !!pending, data: pending }),
    capture: (capture: Capture) => listener?.(capture),
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const first = { id: 1, dataUrl: "data:first" };
const second = { id: 2, dataUrl: "data:second" };

describe("subscribeToCaptures", () => {
  it("replaces the open capture with each new one", async () => {
    const api = source(first);
    const onCapture = vi.fn();

    subscribeToCaptures(api, onCapture);
    await settled();
    api.capture(second);

    expect(onCapture.mock.calls).toEqual([[first], [second]]);
  });

  it("passes a capture on once when it arrives both ways", async () => {
    const api = source(first);
    const onCapture = vi.fn();

    subscribeToCaptures(api, onCapture);
    api.capture(first);
    await settled();

    expect(onCapture).toHaveBeenCalledTimes(1);
  });

  it("does not let a late reply restore an older capture", async () => {
    const api = source(first);
    const onCapture = vi.fn();

    subscribeToCaptures(api, onCapture);
    api.capture(second);
    await settled();

    expect(onCapture.mock.calls).toEqual([[second]]);
  });

  it("keeps a fetched capture if the effect is re-run meanwhile", async () => {
    const api = source(first);
    const onCapture = vi.fn();

    subscribeToCaptures(api, onCapture)();
    await settled();

    expect(onCapture).toHaveBeenCalledWith(first);
  });

  it("stops listening when unsubscribed", async () => {
    const api = source();
    const onCapture = vi.fn();

    subscribeToCaptures(api, onCapture)();
    await settled();
    api.capture(second);

    expect(onCapture).not.toHaveBeenCalled();
  });
});
