import { describe, expect, it } from "vitest";
import {
  findScreenSource,
  selectionToCrop,
} from "../../../main/utils/capture-geometry";

const screenSource = (index: number, displayId: string) => ({
  id: `screen:${index}:0`,
  display_id: displayId,
});

describe("findScreenSource", () => {
  it("returns the only screen on a single monitor", () => {
    const sources = [screenSource(0, "69733")];

    expect(findScreenSource(sources, 69733)).toBe(sources[0]);
  });

  it("matches on display_id, not on the source sequence number", () => {
    // Display 1 is listed second, while another source's id contains a "1"
    const sources = [screenSource(1, "2"), screenSource(0, "1")];

    expect(findScreenSource(sources, 1)).toBe(sources[1]);
    expect(findScreenSource(sources, 2)).toBe(sources[0]);
  });

  it("returns nothing rather than another monitor when no id matches", () => {
    const sources = [screenSource(0, "1"), screenSource(1, "2")];

    expect(findScreenSource(sources, 3)).toBeUndefined();
  });

  it("falls back to the first screen where display ids are not reported", () => {
    const sources = [screenSource(0, ""), screenSource(1, "")];

    expect(findScreenSource(sources, 2)).toBe(sources[0]);
  });

  it("ignores window sources", () => {
    const sources = [
      { id: "window:5:0", display_id: "" },
      screenSource(0, "1"),
    ];

    expect(findScreenSource(sources, 1)).toBe(sources[1]);
  });
});

describe("selectionToCrop", () => {
  const selection = { x: 100, y: 50, width: 200, height: 120 };

  it("scales a selection to a high-density screenshot", () => {
    const display = { x: 0, y: 0, width: 1440, height: 900 };

    expect(
      selectionToCrop({
        selection,
        viewport: display,
        windowBounds: display,
        displayBounds: display,
        imageSize: { width: 2880, height: 1800 },
      })
    ).toEqual({ x: 200, y: 100, width: 400, height: 240 });
  });

  it("is relative to a second monitor's own corner", () => {
    const display = { x: -1920, y: 200, width: 1920, height: 1080 };

    expect(
      selectionToCrop({
        selection,
        viewport: display,
        windowBounds: display,
        displayBounds: display,
        imageSize: { width: 1920, height: 1080 },
      })
    ).toEqual(selection);
  });

  it("allows for an overlay the OS moved below the menu bar", () => {
    const display = { x: 0, y: 0, width: 1440, height: 900 };

    expect(
      selectionToCrop({
        selection,
        viewport: { width: 1440, height: 875 },
        windowBounds: { x: 0, y: 25, width: 1440, height: 875 },
        displayBounds: display,
        imageSize: { width: 1440, height: 900 },
      })
    ).toEqual({ ...selection, y: 75 });
  });

  it("keeps a selection dragged past the edge inside the screenshot", () => {
    const display = { x: 0, y: 0, width: 1000, height: 800 };

    expect(
      selectionToCrop({
        selection: { x: 900, y: 700, width: 300, height: 300 },
        viewport: display,
        windowBounds: display,
        displayBounds: display,
        imageSize: { width: 1000, height: 800 },
      })
    ).toEqual({ x: 900, y: 700, width: 100, height: 100 });
  });
});
