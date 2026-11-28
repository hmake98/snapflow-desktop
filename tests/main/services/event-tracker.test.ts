import { EventEmitter } from "events";
import { describe, expect, it, vi } from "vitest";
import { EventTracker } from "../../../main/services/debug-collector/event-tracker";
import type { DebugEvent } from "../../../main/services/debug-collector/types";

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const KEYS: Record<string, number> = {
  Backspace: 1,
  Tab: 2,
  Enter: 3,
  Space: 4,
  Escape: 5,
  ArrowLeft: 6,
  F5: 7,
  NumpadEnter: 8,
  Delete: 9,
  A: 10,
  Z: 11,
  0: 12,
  9: 13,
  Numpad4: 14,
  NumpadAdd: 15,
  Semicolon: 16,
  Quote: 17,
  Shift: 18,
  Ctrl: 19,
  AltRight: 20,
  Meta: 21,
  CapsLock: 22,
};
const UNLISTED_KEYCODE = 999;

function setUp() {
  const hook = Object.assign(new EventEmitter(), {
    start: vi.fn(),
    stop: vi.fn(),
  });
  const tracker = new EventTracker(() => ({
    uIOhook: hook,
    UiohookKey: KEYS,
  }));
  const received: DebugEvent[] = [];
  tracker.onEvent((event) => received.push(event));
  return { hook, tracker, received };
}

describe("EventTracker", () => {
  it("records only keys that produce no text", () => {
    const { hook, tracker, received } = setUp();
    tracker.start();

    for (const keycode of [...Object.values(KEYS), UNLISTED_KEYCODE]) {
      hook.emit("keydown", { keycode, shiftKey: true, ctrlKey: false });
    }

    expect(received.map((event) => event.data)).toEqual([
      { key: "Tab" },
      { key: "Enter" },
      { key: "Escape" },
      { key: "ArrowLeft" },
      { key: "F5" },
      { key: "Enter" },
    ]);
    expect(tracker.getRecentEvents()).toEqual(received);
  });

  it("records each input once after earlier sessions", () => {
    const { hook, tracker, received } = setUp();
    for (let i = 0; i < 3; i++) {
      tracker.start();
      tracker.stop();
    }
    tracker.start();

    hook.emit("mousedown", { x: 1, y: 2, button: 1 });
    hook.emit("keydown", { keycode: KEYS.Enter });
    hook.emit("wheel", { x: 1, y: 2, rotation: 1, direction: 3 });

    expect(received.map((event) => event.type)).toEqual([
      "click",
      "keypress",
      "scroll",
    ]);
  });

  it("stops listening and forgets recent input when stopped", () => {
    const { hook, tracker } = setUp();
    tracker.start();
    hook.emit("mousedown", { x: 1, y: 2, button: 1 });

    tracker.stop();

    expect(hook.eventNames()).toEqual([]);
    expect(tracker.getRecentEvents()).toEqual([]);
  });

  it("records each input once after a start that failed", () => {
    const { hook, tracker, received } = setUp();
    hook.start.mockImplementationOnce(() => {
      throw new Error("permission missing");
    });
    tracker.start();
    tracker.start();

    hook.emit("mousedown", { x: 1, y: 2, button: 1 });

    expect(received).toHaveLength(1);
  });
});
