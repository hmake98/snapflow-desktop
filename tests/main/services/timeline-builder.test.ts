import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../main/services/debug-collector/timeline-builder";
import type {
  DebugEvent,
  DebugScreenshot,
  DebugSession,
  EventData,
  EventType,
} from "../../../main/services/debug-collector/types";

function event(
  timestamp: number,
  type: EventType = "click",
  data: EventData = {}
): DebugEvent {
  return { id: `event-${timestamp}`, type, timestamp, data };
}

function screenshot(
  timestamp: number,
  linkedEventId?: string
): DebugScreenshot {
  return {
    id: `shot-${timestamp}`,
    timestamp,
    file_path: `/captures/shot-${timestamp}.png`,
    trigger: "manual",
    linked_event_id: linkedEventId,
  };
}

function session(
  events: DebugEvent[],
  screenshots: DebugScreenshot[] = []
): DebugSession {
  return {
    id: "session-1",
    start_time: 0,
    end_time: null,
    events,
    screenshots,
  };
}

describe("buildTimeline", () => {
  it("returns no entries for an empty session", () => {
    expect(buildTimeline(session([]))).toEqual([]);
  });

  it("merges events and screenshots in time order", () => {
    const first = event(1000);
    const last = event(3000);
    const middle = screenshot(2000);

    const timeline = buildTimeline(session([last, first], [middle]));

    expect(timeline.map((entry) => entry.timestamp)).toEqual([
      1000, 2000, 3000,
    ]);
    expect(timeline[0].event).toBe(first);
    expect(timeline[1].screenshot).toBe(middle);
    expect(timeline[2].event).toBe(last);
  });

  it("marks a gap of three seconds or more as inactivity", () => {
    const timeline = buildTimeline(session([event(1000), event(4000)]));

    expect(timeline).toHaveLength(3);
    expect(timeline[1]).toEqual({
      timestamp: 4000,
      event: null,
      screenshot: null,
      description: "No activity for 3 seconds",
    });
  });

  it("does not mark a shorter gap", () => {
    const timeline = buildTimeline(session([event(1000), event(3999)]));

    expect(timeline).toHaveLength(2);
  });

  it("says whether a screenshot followed an event", () => {
    const timeline = buildTimeline(
      session([], [screenshot(1000), screenshot(2000, "event-1500")])
    );

    expect(timeline.map((entry) => entry.description)).toEqual([
      "Screenshot captured",
      "Screenshot captured after event",
    ]);
  });

  it.each<[EventType, EventData, string]>([
    ["click", { x: 10, y: 20, button: 1 }, "Left-click at (10, 20)"],
    ["click", { x: 10, y: 20, button: 2 }, "Right-click at (10, 20)"],
    ["click", { x: 10, y: 20, button: 3 }, "Middle-click at (10, 20)"],
    ["keypress", { key: "Return" }, "Key: Enter"],
    ["keypress", { key: "F5" }, "Key: F5"],
    ["scroll", { x: 5, y: 6, scrollDirection: "up" }, "Scroll up at (5, 6)"],
  ])("describes a %s event with %o", (type, data, description) => {
    const [entry] = buildTimeline(session([event(1000, type, data)]));

    expect(entry.description).toBe(description);
  });
});
