import { describe, expect, it } from "vitest";
import {
  fitToContainer,
  fullResolutionExport,
} from "../../../renderer/utils/editor-geometry";

const container = { width: 1100, height: 620 };

// Konva sizes the exported bitmap as Math.floor(size * pixelRatio)
function exportedSize(
  image: { width: number; height: number },
  devicePixelRatio: number
) {
  const stage = fitToContainer(image, container, devicePixelRatio);
  const settings = fullResolutionExport(image, stage.width);
  return {
    width: Math.floor(settings.width * settings.pixelRatio),
    height: Math.floor(settings.height * settings.pixelRatio),
  };
}

describe("saving an annotated screenshot", () => {
  it.each([
    ["a laptop screen", { width: 2560, height: 1664 }, 2],
    ["a 4K monitor", { width: 3840, height: 2160 }, 1],
    ["two monitors side by side", { width: 4480, height: 1664 }, 2],
    ["a small area", { width: 137, height: 61 }, 2],
    ["a tall area", { width: 311, height: 1999 }, 1.25],
  ])("keeps the resolution of %s", (_name, image, ratio) => {
    expect(exportedSize(image, ratio)).toEqual(image);
  });

  it("keeps the resolution for any screenshot size", () => {
    for (let width = 11; width < 6000; width += 37) {
      const image = { width, height: ((width * 7) % 2999) + 11 };
      expect(exportedSize(image, 2)).toEqual(image);
    }
  });

  it("fits the canvas inside the editor without enlarging it", () => {
    const large = fitToContainer({ width: 3840, height: 2160 }, container, 1);
    const small = fitToContainer({ width: 400, height: 200 }, container, 2);

    expect(large.width).toBeLessThanOrEqual(container.width);
    expect(large.height).toBeLessThanOrEqual(container.height);
    expect(small).toEqual({ width: 200, height: 100 });
  });
});
