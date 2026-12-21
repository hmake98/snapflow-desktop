import { execFile } from "child_process";
import os from "os";
import { app, desktopCapturer, screen } from "electron";
import log from "electron-log";
import type { ContextEnvironment, ContextWindow } from "./types";

/** Time each collector gets before capture goes on without it. */
export const COLLECTOR_BUDGET_MS = 500;
// Leaves the window-title fallback time to answer within the budget.
const OSASCRIPT_TIMEOUT_MS = 350;

/**
 * The collector's result, or undefined when it fails or runs past its
 * budget. Capture never waits longer and never fails because of a collector.
 */
export async function runCollector<T>(
  name: string,
  collect: () => T | Promise<T>,
  budgetMs = COLLECTOR_BUDGET_MS
): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      log.warn(`[CaptureContext] ${name} skipped after ${budgetMs} ms`);
      resolve(undefined);
    }, budgetMs);
  });
  // Started at once, so what it reads is the moment it was called.
  const work = new Promise<T>((resolve) => resolve(collect())).catch(
    (error) => {
      log.warn(`[CaptureContext] ${name} failed:`, error);
      return undefined;
    }
  );
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function osName(): string {
  const names: Record<string, string> = {
    darwin: "macOS",
    win32: "Windows",
    linux: "Linux",
  };
  return `${names[process.platform] ?? process.platform} ${os.release()}`;
}

export function collectEnvironment(): ContextEnvironment {
  return {
    os: osName(),
    displays: screen.getAllDisplays().map((display) => ({
      width: display.size.width,
      height: display.size.height,
      scale: display.scaleFactor,
    })),
    locale: app.getLocale(),
    appVersion: app.getVersion(),
  };
}

/** Used when every environment detail failed: capture still writes a file. */
export function unknownEnvironment(): ContextEnvironment {
  let appVersion = "unknown";
  try {
    appVersion = app.getVersion();
  } catch {
    // keep "unknown"
  }
  return { os: osName(), displays: [], locale: "unknown", appVersion };
}

const BROWSER_NAMES = [
  "chrome",
  "firefox",
  "safari",
  "edge",
  "brave",
  "arc",
  "opera",
];

/** Most apps title their windows "Page or document – App Name". */
export function appNameFromTitle(windowTitle: string): string {
  const match = windowTitle.match(/\s[—–-]\s+([^—–-]+)\s*$/);
  if (match && match[1]) return match[1].trim();
  return windowTitle.split(/\s/)[0] ?? windowTitle;
}

/** A page URL, when a browser shows one in its window title. */
export function urlFromTitle(
  appName: string,
  windowTitle: string
): string | undefined {
  const isBrowser = BROWSER_NAMES.some((name) =>
    appName.toLowerCase().includes(name)
  );
  if (!isBrowser) return undefined;
  return windowTitle.match(/https?:\/\/[^\s]+/)?.[0];
}

// Reads the macOS window list, front to back, without Accessibility
// permission. Titles need Screen Recording, which capture already has.
// Transparent windows and strips under 100 points (tool palettes, emulator
// side bars) are passed over.
const MAC_WINDOW = `
ObjC.import("CoreGraphics");
function run(argv) {
  var ownPid = Number(argv[0]);
  var wanted = Number(argv[1]);
  var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(wanted ? 8 : 17, wanted)));
  for (var i = 0; i < list.length; i++) {
    var w = list[i];
    var b = w.kCGWindowBounds || {};
    if (!wanted) {
      if (w.kCGWindowLayer !== 0 || w.kCGWindowOwnerPID === ownPid) continue;
      if (w.kCGWindowAlpha === 0) continue;
      if (!(b.Width >= 100 && b.Height >= 100)) continue;
    }
    return JSON.stringify({
      app: w.kCGWindowOwnerName || "",
      title: w.kCGWindowName || "",
      bounds: { x: b.X, y: b.Y, width: b.Width, height: b.Height }
    });
  }
  return "";
}`;

/** `windowNumber` 0 asks for the front window that is not SnapFlow's. */
function macWindow(windowNumber: number): Promise<ContextWindow | undefined> {
  return new Promise((resolve, reject) => {
    execFile(
      "osascript",
      [
        "-l",
        "JavaScript",
        "-e",
        MAC_WINDOW,
        String(process.pid),
        String(windowNumber),
      ],
      { timeout: OSASCRIPT_TIMEOUT_MS },
      (error, stdout) => {
        if (error) return reject(error);
        const text = stdout.trim();
        if (!text) return resolve(undefined);
        const found = JSON.parse(text) as ContextWindow;
        resolve({ ...found, url: urlFromTitle(found.app, found.title) });
      }
    );
  });
}

// Elsewhere only window titles are known, without bounds. With no window
// chosen, it is the first not SnapFlow's, which is not always the front one.
async function windowFromTitle(
  windowId?: string
): Promise<ContextWindow | undefined> {
  const sources = await desktopCapturer.getSources({
    types: ["window"],
    thumbnailSize: { width: 0, height: 0 },
  });
  const source = windowId
    ? sources.find((candidate) => candidate.id === windowId)
    : sources.find((candidate) => {
        const name = candidate.name.trim();
        return name.length > 0 && !name.toLowerCase().includes("snapflow");
      });
  const title = source?.name.trim();
  if (!title) return undefined;
  const appName = appNameFromTitle(title);
  return { app: appName, title, url: urlFromTitle(appName, title) };
}

async function findWindow(
  windowId?: string
): Promise<ContextWindow | undefined> {
  // A capture source ID is "window:<system window number>:<index>".
  const windowNumber = windowId ? Number(windowId.split(":")[1]) : 0;
  if (process.platform === "darwin" && Number.isInteger(windowNumber)) {
    try {
      const found = await macWindow(windowNumber);
      if (found) return found;
    } catch (error) {
      log.warn("[CaptureContext] macOS window list failed:", error);
    }
  }
  return windowFromTitle(windowId);
}

/** The window in front of SnapFlow's own windows, with its bounds on macOS. */
export function collectFrontWindow(): Promise<ContextWindow | undefined> {
  return findWindow();
}

/** The window the user chose to capture, or undefined when it is not found. */
export function collectChosenWindow(
  windowId: string
): Promise<ContextWindow | undefined> {
  return findWindow(windowId);
}
