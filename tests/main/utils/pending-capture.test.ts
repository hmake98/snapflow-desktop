import { describe, expect, it, vi } from "vitest";
import { PendingCapture } from "../../../main/utils/pending-capture";

describe("PendingCapture", () => {
  it("sends each capture to an editor that is already open", () => {
    const pending = new PendingCapture();
    const send = vi.fn();

    expect(pending.deliver("data:first", "fullscreen", { send })).toBe(1);
    expect(pending.deliver("data:second", "fullscreen", { send })).toBe(2);

    expect(send.mock.calls.slice(2)).toEqual([
      ["navigate", "/annotate"],
      [
        "screenshot-captured",
        { id: 2, dataUrl: "data:second", mode: "fullscreen" },
      ],
    ]);
  });

  it("holds the newest capture for an editor that opens later, once", () => {
    const pending = new PendingCapture();

    pending.deliver("data:first", "region");
    pending.deliver("data:second", "region");

    expect(pending.take()?.dataUrl).toBe("data:second");
    expect(pending.take()).toBeNull();
  });
});
