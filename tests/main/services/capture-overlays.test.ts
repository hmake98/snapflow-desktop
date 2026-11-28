import log from "electron-log";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CaptureOverlayService } from "../../../main/services/capture-overlays";

const electron = vi.hoisted(() => ({
  displays: [] as {
    id: number;
    bounds: { x: number; y: number; width: number; height: number };
  }[],
  cursorDisplay: 0,
  shortcuts: new Map<string, () => void>(),
  escapeTaken: false,
  windows: [] as any[],
}));

vi.mock("electron", () => ({
  app: { dock: { show: vi.fn() } },
  screen: {
    getAllDisplays: () => electron.displays,
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => electron.displays[electron.cursorDisplay],
  },
  globalShortcut: {
    register: (key: string, handler: () => void) => {
      if (electron.escapeTaken) return false;
      electron.shortcuts.set(key, handler);
      return true;
    },
    unregister: (key: string) => electron.shortcuts.delete(key),
  },
  BrowserWindow: class {
    webContents = { id: electron.windows.length + 1 };
    destroyed = false;
    focus = vi.fn();
    private onClosed = () => {};
    constructor(readonly options: any) {
      electron.windows.push(this);
    }
    on(_event: string, handler: () => void) {
      this.onClosed = handler;
    }
    close() {
      this.destroyed = true;
      this.onClosed();
    }
    isDestroyed() {
      return this.destroyed;
    }
    getContentBounds() {
      const { x, y, width, height } = this.options;
      return { x, y, width, height };
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
  },
}));

vi.mock("electron-log", () => ({ default: { error: vi.fn() } }));

const monitor = (id: number, x: number) => ({
  id,
  bounds: { x, y: 0, width: 1000, height: 800 },
});

const openWindows = () => electron.windows.filter((w) => !w.destroyed);

describe.each([
  ["one monitor", [monitor(11, 0)]],
  ["two monitors", [monitor(11, 0), monitor(22, 1000)]],
])("capture overlays on %s", (_name, displays) => {
  let service: CaptureOverlayService;
  let onCancel: () => void;
  let loadRoute: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
    electron.displays = displays;
    electron.cursorDisplay = displays.length - 1;
    electron.shortcuts.clear();
    electron.escapeTaken = false;
    electron.windows = [];
    service = new CaptureOverlayService();
    onCancel = vi.fn(() => service.close());
    loadRoute = vi.fn(async () => {});
    service.configure({ preloadPath: "preload.js", loadRoute, onCancel });
  });

  it("covers every monitor and focuses the one with the cursor", async () => {
    await service.openArea();

    expect(openWindows().map((w) => w.options.x)).toEqual(
      displays.map((d) => d.bounds.x)
    );
    expect(openWindows().at(-1).focus).toHaveBeenCalled();
  });

  it("closes every area overlay on Escape and releases the key", async () => {
    await service.openArea();

    electron.shortcuts.get("Escape")!();

    expect(onCancel).toHaveBeenCalled();
    expect(openWindows()).toEqual([]);
    expect(electron.shortcuts.has("Escape")).toBe(false);
    expect(service.isOpen).toBe(false);
  });

  it("logs a refused Escape shortcut and still opens", async () => {
    electron.escapeTaken = true;

    await service.openArea();

    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("Escape"));
    expect(openWindows()).toHaveLength(displays.length);
  });

  it("identifies the monitor an area was drawn on", async () => {
    await service.openArea();

    displays.forEach((display, index) => {
      const { id } = electron.windows[index].webContents;
      expect(service.getAreaTarget(id)).toEqual({
        displayId: display.id,
        windowBounds: display.bounds,
      });
    });
  });

  it("ignores a second request while overlays are up", async () => {
    await service.openArea();
    await service.openArea();

    expect(electron.windows).toHaveLength(displays.length);
  });

  it("treats Escape during loading as a cancel, not a failure", async () => {
    loadRoute.mockImplementation(async () => {
      await Promise.resolve();
      electron.shortcuts.get("Escape")?.();
      throw new Error("window closed while loading");
    });

    await expect(service.openArea()).resolves.toBeUndefined();
    expect(openWindows()).toEqual([]);
  });

  it("cleans up and reports a page that fails to load", async () => {
    loadRoute.mockRejectedValue(new Error("load failed"));

    await expect(service.openArea()).rejects.toThrow("load failed");
    expect(openWindows()).toEqual([]);
    expect(electron.shortcuts.has("Escape")).toBe(false);
  });

  it("has the window list ready before the picker page loads", async () => {
    const data = { backgroundDataUrl: "data:,", windows: [] };
    let seenOnLoad: unknown;
    loadRoute.mockImplementation(async () => {
      seenOnLoad = service.getPickerData();
    });

    await service.openWindowPicker(async (displayId) => {
      expect(displayId).toBe(displays.at(-1)!.id);
      expect(electron.windows).toHaveLength(0);
      return data;
    });

    expect(seenOnLoad).toBe(data);
    expect(openWindows()).toHaveLength(1);
    expect(openWindows()[0].options.x).toBe(displays.at(-1)!.bounds.x);

    electron.shortcuts.get("Escape")!();
    expect(openWindows()).toEqual([]);
    expect(service.getPickerData()).toBeNull();
  });

  it("opens no picker if cancelled while the windows are listed", async () => {
    await service.openWindowPicker(async () => {
      electron.shortcuts.get("Escape")!();
      return { backgroundDataUrl: "data:,", windows: [] };
    });

    expect(electron.windows).toEqual([]);
    expect(service.isOpen).toBe(false);
  });
});
