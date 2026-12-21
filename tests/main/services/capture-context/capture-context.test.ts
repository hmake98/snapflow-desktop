import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CaptureContextService,
  annotationsFromWindow,
  noteFromWindow,
  stepsFromSession,
} from "../../../../main/services/capture-context";
import { runCollector } from "../../../../main/services/capture-context/collectors";
import type { PendingSession } from "../../../../main/services/pending-session";
import { storageManager } from "../../../../main/utils/storage";

const electron = vi.hoisted(() => ({
  displays: [{ size: { width: 1512, height: 982 }, scaleFactor: 2 }] as {
    size: { width: number; height: number };
    scaleFactor: number;
  }[],
  locale: "en-GB",
  sources: [] as { id?: string; name: string }[],
  failScreen: false,
}));
const osascript = vi.hoisted(() => ({
  reply: "" as string | Error,
  delayMs: 0,
}));

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(),
    getLocale: () => electron.locale,
    getVersion: () => "1.3.0",
  },
  screen: {
    getAllDisplays: () => {
      if (electron.failScreen) throw new Error("no screen");
      return electron.displays;
    },
  },
  desktopCapturer: { getSources: async () => electron.sources },
}));
vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("child_process", () => ({
  execFile: (
    _file: string,
    _args: string[],
    options: { timeout: number },
    done: (error: Error | null, stdout: string) => void
  ) => {
    const reply = osascript.reply;
    const timedOut = osascript.delayMs >= options.timeout;
    setTimeout(
      () => {
        if (timedOut) done(new Error("timed out"), "");
        else if (reply instanceof Error) done(reply, "");
        else done(null, reply);
      },
      Math.min(osascript.delayMs, options.timeout)
    );
  },
}));

// Typed text and secrets the fixture holds; none may reach context.json.
const TYPED = ["h", "u", "n", "t", "e", "r", "2"];
const SECRETS = [
  "jane.doe@example.com",
  ["ghp", "Ab1".repeat(12)].join("_"), // a fake, built so none is stored
  "4111 1111 1111 1111",
  "s3cr3t-value",
];

function sessionFixture(): PendingSession {
  const start = Date.UTC(2026, 11, 20, 10, 0, 0);
  return {
    id: "session-1",
    start_time: start,
    end_time: start + 9000,
    events: [
      {
        id: "e1",
        type: "click",
        timestamp: start + 1000,
        data: { x: 10, y: 20, button: 1 },
        linked_screenshot_id: "s1",
      },
      ...TYPED.map((key, i) => ({
        id: `k${i}`,
        type: "keypress",
        timestamp: start + 2000 + i,
        data: { key },
      })),
      {
        id: "e2",
        type: "keypress",
        timestamp: start + 3000,
        data: { key: "Enter" },
      },
      {
        id: "e3",
        type: "scroll",
        timestamp: start + 4000,
        data: { x: 1, y: 2 },
      },
      { id: "e4", type: "mystery", timestamp: start + 5000, data: {} },
    ],
    screenshots: [
      {
        id: "s1",
        timestamp: start + 1100,
        file_path: "/library/debug_s1/capture.png",
        trigger: "manual",
        windowMeta: { appName: "Finder", windowTitle: "Downloads" },
      },
      {
        id: "s2",
        timestamp: start + 8000,
        file_path: "/library/debug_s2/capture.png",
        trigger: "manual",
        windowMeta: {
          appName: "Google Chrome",
          windowTitle: `Account of ${SECRETS[0]}`,
          url: "https://shop.test/reset?token=s3cr3t-value",
          bounds: { x: 0, y: 25, width: 1200, height: 800 },
        },
      },
    ],
    timeline: [],
  };
}

let baseDir: string;
let service: CaptureContextService;
const platform = process.platform;

function onPlatform(name: string): void {
  Object.defineProperty(process, "platform", { value: name });
}

beforeEach(async () => {
  baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "snapflow-context-"));
  storageManager.setBaseDir(baseDir);
  storageManager.clearCurrentUser();
  service = new CaptureContextService();
  electron.failScreen = false;
  electron.sources = [];
  osascript.reply = "";
  osascript.delayMs = 0;
  onPlatform("darwin");
});

afterEach(async () => {
  onPlatform(platform);
  vi.useRealTimers();
  await fs.rm(baseDir, { recursive: true, force: true });
});

describe("runCollector", () => {
  it("skips a collector that runs past its budget", async () => {
    vi.useFakeTimers();
    const slow = runCollector("slow", () => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(500);
    await expect(slow).resolves.toBeUndefined();
  });

  it("skips a collector that fails", async () => {
    await expect(
      runCollector("broken", () => {
        throw new Error("boom");
      })
    ).resolves.toBeUndefined();
  });

  it("returns what a collector finds in time", async () => {
    await expect(runCollector("quick", () => 42)).resolves.toBe(42);
  });
});

describe("a screenshot's context", () => {
  it("keeps the front window, displays and scale noted at capture", async () => {
    osascript.reply = JSON.stringify({
      app: "Code",
      title: "main.ts — shop-web",
      bounds: { x: 0, y: 33, width: 1406, height: 923 },
    });
    service.noteCapture(7, "fullscreen");
    osascript.reply = JSON.stringify({ app: "Later", title: "Other" });

    const context = await service.forScreenshot({
      captureId: 7,
      annotations: [
        { kind: "box", bounds: { x: 1, y: 2, width: 3, height: 4 } },
      ],
      note: "  The total   should update  ",
    });

    expect(context).toMatchObject({
      schemaVersion: 1,
      environment: {
        os: expect.stringMatching(/^macOS /),
        displays: [{ width: 1512, height: 982, scale: 2 }],
        locale: "en-GB",
        appVersion: "1.3.0",
      },
      window: {
        app: "Code",
        title: "main.ts — shop-web",
        bounds: { x: 0, y: 33, width: 1406, height: 923 },
      },
      annotations: [
        { kind: "box", bounds: { x: 1, y: 2, width: 3, height: 4 } },
      ],
      steps: [],
      code: [],
      note: "The total should update",
      redactions: 0,
    });
  });

  it("is still made when every collector fails", async () => {
    electron.failScreen = true;
    osascript.reply = new Error("osascript missing");
    electron.sources = [];

    service.noteCapture(99, "fullscreen");
    const context = await service.forScreenshot({ captureId: 99 });

    expect(context.environment).toEqual({
      os: expect.stringMatching(/^macOS /),
      displays: [],
      locale: "unknown",
      appVersion: "1.3.0",
    });
    expect(context.window).toBeUndefined();
  });

  it("is still made when the window lookup is too slow", async () => {
    vi.useFakeTimers();
    osascript.delayMs = 5000;
    service.noteCapture(1, "fullscreen");
    const pending = service.forScreenshot({ captureId: 1 });
    await vi.advanceTimersByTimeAsync(500);
    const context = await pending;
    expect(context.window).toBeUndefined();
    expect(context.environment.displays).toHaveLength(1);
  });

  it("falls back to window titles off macOS, without bounds", async () => {
    onPlatform("win32");
    electron.sources = [
      { name: "SnapFlow" },
      { name: "Checkout – Google Chrome" },
    ];
    service.noteCapture(1, "fullscreen");
    const context = await service.forScreenshot({ captureId: 1 });
    expect(context.window).toEqual({
      app: "Google Chrome",
      title: "Checkout – Google Chrome",
    });
  });
});

describe("which window a screenshot records", () => {
  beforeEach(() => {
    onPlatform("win32");
    electron.sources = [
      { id: "window:1:0", name: "Downloads" },
      { id: "window:2:0", name: "Checkout – Google Chrome" },
    ];
  });

  it("is the chosen one for a window capture, also on a retried save", async () => {
    service.noteCapture(1, "window", "window:2:0");
    const first = await service.forScreenshot({ captureId: 1 });
    electron.sources = [];
    const retried = await service.forScreenshot({ captureId: 1 });

    expect(first.window?.title).toBe("Checkout – Google Chrome");
    expect(retried).toEqual(first);
  });

  it.each([undefined, "window:9:0"])(
    "is none when the chosen window is unknown (%s)",
    async (windowId) => {
      service.noteCapture(1, "window", windowId);
      const context = await service.forScreenshot({ captureId: 1 });
      expect(context.window).toBeUndefined();
    }
  );

  it("is none when the capture moment was not noted", async () => {
    const context = await service.forScreenshot({ captureId: 5 });
    expect(context.window).toBeUndefined();
  });

  it("still comes from the title when the macOS lookup hangs", async () => {
    onPlatform("darwin");
    vi.useFakeTimers();
    osascript.delayMs = 5000;
    service.noteCapture(1, "window", "window:2:0");
    const pending = service.forScreenshot({ captureId: 1 });
    await vi.advanceTimersByTimeAsync(500);
    expect((await pending).window?.title).toBe("Checkout – Google Chrome");
  });
});

describe("annotationsFromWindow", () => {
  it("keeps well-formed annotations and rounds their bounds", () => {
    expect(
      annotationsFromWindow([
        {
          kind: "text",
          bounds: { x: 1.4, y: 2.6, width: 3, height: 4 },
          text: " Wrong total ",
        },
        { kind: "laser", bounds: { x: 0, y: 0, width: -5, height: 1 } },
        { kind: "box", bounds: { x: "1", y: 0, width: 1, height: 1 } },
        null,
      ])
    ).toEqual([
      {
        kind: "text",
        bounds: { x: 1, y: 3, width: 3, height: 4 },
        text: "Wrong total",
      },
      { kind: "other", bounds: { x: 0, y: 0, width: 0, height: 1 } },
    ]);
    expect(annotationsFromWindow("nope")).toEqual([]);
  });
});

describe("noteFromWindow", () => {
  it("keeps one trimmed line", () => {
    expect(noteFromWindow("a\nb")).toBe("a b");
    expect(noteFromWindow("   ")).toBeUndefined();
    expect(noteFromWindow(3)).toBeUndefined();
  });
});

describe("a session's context", () => {
  it("records clicks, action keys and scrolls but no typed text", () => {
    expect(stepsFromSession(sessionFixture())).toEqual([
      {
        at: 1000,
        action: "click",
        screenshot: "/library/debug_s1/capture.png",
      },
      { at: 3000, action: "key" },
      { at: 4000, action: "scroll" },
    ]);
  });

  it("uses the last window seen and the session start", async () => {
    const context = await service.forSession(sessionFixture(), "Sent once");
    expect(context.capturedAt).toBe("2026-12-20T10:00:00.000Z");
    expect(context.window).toMatchObject({
      app: "Google Chrome",
      bounds: { x: 0, y: 25, width: 1200, height: 800 },
    });
    expect(context.annotations).toEqual([]);
    expect(context.note).toBe("Sent once");
  });
});

describe("a session's environment", () => {
  it("is the one kept from the session start", async () => {
    const contextEnvironment = {
      os: "macOS 1.0",
      displays: [{ width: 2560, height: 1440, scale: 1 }],
      locale: "fr-FR",
      appVersion: "1.0.0",
    };
    const context = await service.forSession({
      ...sessionFixture(),
      contextEnvironment,
    });
    expect(context.environment).toEqual(contextEnvironment);
  });
});

describe("writing and reading context.json", () => {
  it("redacts before writing, so the file holds no secrets or typed text", async () => {
    const context = await service.forSession(
      sessionFixture(),
      `Pay with ${SECRETS[2]} as ${SECRETS[0]}`
    );
    context.annotations = annotationsFromWindow([
      {
        kind: "text",
        bounds: { x: 0, y: 0, width: 1, height: 1 },
        text: SECRETS[1],
      },
    ]);

    const filePath = await service.write("SF-1", context);
    const written = await fs.readFile(filePath, "utf-8");

    expect(path.basename(filePath)).toBe("context.json");
    for (const secret of SECRETS) expect(written).not.toContain(secret);
    expect(written).not.toMatch(/"key":|"data"|hunter2/);
    const saved = JSON.parse(written);
    expect(saved.redactions).toBe(5);
    expect(saved.steps.map((step: { action: string }) => step.action)).toEqual([
      "click",
      "key",
      "scroll",
    ]);
  });

  it("reads a saved context back", async () => {
    const context = await service.forScreenshot({});
    const contextPath = await service.write("SF-2", context);
    await expect(service.read({ contextPath })).resolves.toMatchObject({
      schemaVersion: 1,
    });
  });

  it("has nothing for old snaps, unknown versions or files outside the library", async () => {
    await expect(service.read({})).resolves.toBeNull();

    const future = await storageManager.saveCapture(
      "SF-3",
      "context.json",
      Buffer.from(JSON.stringify({ schemaVersion: 2 }))
    );
    await expect(service.read({ contextPath: future })).resolves.toBeNull();

    const outside = path.join(os.tmpdir(), "outside-context.json");
    await fs.writeFile(outside, JSON.stringify({ schemaVersion: 1 }));
    await expect(service.read({ contextPath: outside })).resolves.toBeNull();
    await fs.rm(outside, { force: true });
  });
});
