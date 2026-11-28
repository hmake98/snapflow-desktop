import { describe, expect, it } from "vitest";
import { summarizeTimeline } from "../../../main/services/debug-collector/recorded-activity";

function entry(type: string, data: { key?: string } = {}) {
  return { event: { type, data } };
}

describe("summarizeTimeline", () => {
  it("counts clicks and lists action keys without any typed text", () => {
    const timeline = [
      entry("click"),
      ...["Q", "7", "Space", "Enter", "F5", "F5", "Tab", "ArrowUp"].map((key) =>
        entry("keypress", { key })
      ),
      { event: null },
      entry("click"),
    ];

    expect(summarizeTimeline(timeline)).toEqual({
      clickCount: 2,
      shortcuts: ["Enter", "F5"],
    });
  });

  it("accepts a missing timeline", () => {
    expect(summarizeTimeline(undefined)).toEqual({
      clickCount: 0,
      shortcuts: [],
    });
  });
});
