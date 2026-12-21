import { describe, expect, it } from "vitest";
import { annotationData } from "../../../renderer/utils/annotation-data";

describe("annotationData", () => {
  const rects: Record<
    string,
    { x: number; y: number; width: number; height: number }
  > = {
    a: { x: 10, y: 20, width: 30, height: 40 },
    b: { x: 1.2, y: 2.4, width: 5, height: 5 },
    c: { x: 0, y: 0, width: 100, height: 20 },
    d: { x: 50, y: 50, width: 10, height: 10 },
  };

  it("maps shapes to kinds, in pixels of the saved image", () => {
    expect(
      annotationData(
        [
          { id: "a", type: "rect" },
          { id: "b", type: "arrow" },
          { id: "c", type: "text", text: "Wrong total" },
          { id: "d", type: "circle" },
          { id: "e", type: "line" },
        ],
        (id) => rects[id],
        2
      )
    ).toEqual([
      { kind: "box", bounds: { x: 20, y: 40, width: 60, height: 80 } },
      { kind: "arrow", bounds: { x: 2, y: 5, width: 10, height: 10 } },
      {
        kind: "text",
        bounds: { x: 0, y: 0, width: 200, height: 40 },
        text: "Wrong total",
      },
      { kind: "other", bounds: { x: 100, y: 100, width: 20, height: 20 } },
    ]);
  });
});
