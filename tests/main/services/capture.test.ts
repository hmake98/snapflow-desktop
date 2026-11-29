import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureService } from "../../../main/services/capture";

const electron = vi.hoisted(() => ({
  displays: [] as {
    id: number;
    scaleFactor: number;
    bounds: { x: number; y: number; width: number; height: number };
    workArea: { x: number; y: number; width: number; height: number };
  }[],
  sources: [] as unknown[],
  clipboard: vi.fn(),
}));

vi.mock("electron", () => ({
  screen: {
    getAllDisplays: () => electron.displays,
    getPrimaryDisplay: () => ({
      ...electron.displays[0],
      size: electron.displays[0].bounds,
    }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => electron.displays[0],
  },
  desktopCapturer: { getSources: async () => electron.sources },
  clipboard: { write: electron.clipboard },
  ClipboardItem: class {},
  BrowserWindow: {},
  nativeImage: {},
  systemPreferences: {},
}));

vi.mock("electron-log", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock("../../../main/utils/storage", () => ({ storageManager: {} }));

function monitor(id: number, x: number, scaleFactor: number) {
  const bounds = { x, y: 0, width: 1000, height: 800 };
  return { id, scaleFactor, bounds, workArea: bounds };
}

function image(name: string, width: number, height: number) {
  return {
    getSize: () => ({ width, height }),
    isEmpty: () => false,
    toPNG: () => Buffer.from(name.padEnd(2000, ".")),
    crop: vi.fn((r: { width: number; height: number }) =>
      image(`${name}-crop`, r.width, r.height)
    ),
  };
}

const pixels = (result: { buffer: Buffer }) =>
  result.buffer.toString().replace(/\.+$/, "");

describe("capturing on two monitors", () => {
  // Listed in an order where source ids say nothing about the display
  const second = image("second", 1000, 800);
  const first = image("first", 2000, 1600);

  beforeEach(() => {
    vi.clearAllMocks();
    electron.displays = [monitor(1, 0, 2), monitor(2, 1000, 1)];
    electron.sources = [
      { id: "screen:0:0", display_id: "2", thumbnail: second },
      { id: "screen:1:0", display_id: "1", thumbnail: first },
    ];
  });

  it("grabs the monitor that was asked for", async () => {
    expect(pixels(await captureService.captureSpecificScreen(1))).toBe("first");
    expect(pixels(await captureService.captureSpecificScreen(2))).toBe(
      "second"
    );
  });

  it("crops an area from the monitor it was drawn on", async () => {
    const bounds = electron.displays[1].bounds;

    const result = await captureService.captureScreenshot({
      mode: "region",
      bounds: { x: 10, y: 20, width: 300, height: 200 },
      region: { displayId: 2, windowBounds: bounds, viewport: bounds },
    });

    expect(pixels(result)).toBe("second-crop");
    expect(second.crop).toHaveBeenCalledWith({
      x: 10,
      y: 20,
      width: 300,
      height: 200,
    });
    expect(first.crop).not.toHaveBeenCalled();
  });

  it("rejects an area capture when its monitor returns no image", async () => {
    const empty = { ...image("empty", 0, 0), isEmpty: () => true };
    electron.sources = [
      { id: "screen:0:0", display_id: "2", thumbnail: second },
      { id: "screen:1:0", display_id: "1", thumbnail: empty },
    ];
    const bounds = electron.displays[0].bounds;

    await expect(
      captureService.captureScreenshot({
        mode: "region",
        bounds: { x: 10, y: 20, width: 300, height: 200 },
        region: { displayId: 1, windowBounds: bounds, viewport: bounds },
      })
    ).rejects.toThrow("empty image");
    expect(electron.clipboard).not.toHaveBeenCalled();
  });
});

describe("capturing on one monitor", () => {
  const only = image("only", 2000, 1600);

  beforeEach(() => {
    vi.clearAllMocks();
    electron.displays = [monitor(1, 0, 2)];
    electron.sources = [{ id: "screen:0:0", display_id: "1", thumbnail: only }];
  });

  it("crops an area at the screenshot's pixel density", async () => {
    const bounds = electron.displays[0].bounds;

    await captureService.captureScreenshot({
      mode: "region",
      bounds: { x: 10, y: 20, width: 300, height: 200 },
      region: { displayId: 1, windowBounds: bounds, viewport: bounds },
    });

    expect(only.crop).toHaveBeenCalledWith({
      x: 20,
      y: 40,
      width: 600,
      height: 400,
    });
  });

  it("grabs a backdrop without replacing the clipboard", async () => {
    await captureService.grabDisplay(1);

    expect(electron.clipboard).not.toHaveBeenCalled();
  });
});
