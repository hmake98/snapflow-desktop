import { app, BrowserWindow, globalShortcut, screen } from "electron";
import log from "electron-log";
import type { Rect } from "../utils/capture-geometry";

export interface WindowPickerData {
  backgroundDataUrl: string;
  windows: { id: string; name: string; thumbnail: string }[];
}

export interface AreaTarget {
  displayId: number;
  windowBounds: Rect;
}

interface OverlayConfig {
  preloadPath: string;
  loadRoute: (
    window: InstanceType<typeof BrowserWindow>,
    route: string
  ) => Promise<void>;
  /** Called when the user presses Escape while any overlay is up. */
  onCancel: () => void;
}

type DisplayInfo = ReturnType<typeof screen.getPrimaryDisplay>;

/** Owns the full-screen windows used to pick an area or a window to capture. */
export class CaptureOverlayService {
  private config: OverlayConfig | null = null;
  private overlays = new Map<
    number,
    { window: InstanceType<typeof BrowserWindow>; displayId: number }
  >();
  private pickerData: WindowPickerData | null = null;
  private active = false;
  // Bumped on every close so an open() that is still awaiting can tell that it
  // was cancelled and must not leave a window behind.
  private generation = 0;

  configure(config: OverlayConfig): void {
    this.config = config;
  }

  get isOpen(): boolean {
    return this.active;
  }

  /** One overlay per display: macOS confines a window to a single screen. */
  async openArea(): Promise<void> {
    if (this.active) return;
    const generation = this.begin();

    await this.guard(generation, async () => {
      const cursorDisplayId = screen.getDisplayNearestPoint(
        screen.getCursorScreenPoint()
      ).id;
      await Promise.all(
        screen
          .getAllDisplays()
          .map((display) =>
            this.createOverlay(
              display,
              "/area-capture",
              display.id === cursorDisplayId
            )
          )
      );
    });
  }

  /**
   * @param prepare Runs before the overlay exists, so the screenshot and window
   *                list never include the overlay itself.
   */
  async openWindowPicker(
    prepare: (displayId: number) => Promise<WindowPickerData>
  ): Promise<void> {
    if (this.active) return;
    const generation = this.begin();

    await this.guard(generation, async () => {
      const display = screen.getDisplayNearestPoint(
        screen.getCursorScreenPoint()
      );
      const data = await prepare(display.id);
      if (generation !== this.generation) return;
      this.pickerData = data;
      await this.createOverlay(display, "/window-capture", true);
    });
  }

  getPickerData(): WindowPickerData | null {
    return this.pickerData;
  }

  /** The display an area selection was drawn on, identified by its sender. */
  getAreaTarget(webContentsId: number): AreaTarget | null {
    const overlay = this.overlays.get(webContentsId);
    if (!overlay || overlay.window.isDestroyed()) return null;
    return {
      displayId: overlay.displayId,
      windowBounds: overlay.window.getContentBounds(),
    };
  }

  close(): void {
    if (!this.active) return;
    this.generation++;
    this.active = false;
    this.pickerData = null;
    globalShortcut.unregister("Escape");

    const open = Array.from(this.overlays.values());
    this.overlays.clear();
    for (const { window } of open) {
      if (!window.isDestroyed()) window.close();
    }
    this.restoreDock();
  }

  private begin(): number {
    this.active = true;
    // An overlay raised by a global shortcut does not reliably get keyboard
    // focus, so a keydown listener inside the page is not enough.
    if (!globalShortcut.register("Escape", () => this.config?.onCancel())) {
      log.error("[Shortcuts] Failed to register Escape");
    }
    return this.generation;
  }

  private async guard(
    generation: number,
    open: () => Promise<void>
  ): Promise<void> {
    try {
      await open();
    } catch (error) {
      // Closing a window while it loads rejects the load; that is a cancel.
      if (generation !== this.generation) return;
      this.close();
      throw error;
    }
  }

  private async createOverlay(
    display: DisplayInfo,
    route: string,
    takeFocus: boolean
  ): Promise<void> {
    if (!this.config) throw new Error("Capture overlays are not configured");
    const { x, y, width, height } = display.bounds;

    const window = new BrowserWindow({
      width,
      height,
      x,
      y,
      transparent: true,
      frame: false,
      alwaysOnTop: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      enableLargerThanScreen: true,
      backgroundColor: "#00000000",
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: this.config.preloadPath,
      },
    });
    const id = window.webContents.id;
    this.overlays.set(id, { window, displayId: display.id });

    window.on("closed", () => {
      // A window closed by any other route takes the rest down with it.
      if (this.overlays.delete(id)) this.close();
    });

    window.setAlwaysOnTop(true, "screen-saver", 1);
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // setVisibleOnAllWorkspaces can hide the dock icon on macOS.
    this.restoreDock();

    await this.config.loadRoute(window, route);
    if (takeFocus && !window.isDestroyed()) window.focus();
  }

  private restoreDock(): void {
    if (process.platform === "darwin") app.dock?.show();
  }
}

export const captureOverlayService = new CaptureOverlayService();
