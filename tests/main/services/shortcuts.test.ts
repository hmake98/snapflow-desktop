import { beforeEach, describe, expect, it, vi } from "vitest";
import { ShortcutService, SHORTCUTS } from "../../../main/services/shortcuts";
import { captureShortcutHints } from "../../../renderer/utils/shortcut-hints";

const electron = vi.hoisted(() => ({
  held: new Set<string>(),
  taken: new Set<string>(),
}));

vi.mock("electron", () => ({
  globalShortcut: {
    register: (key: string) => {
      if (electron.taken.has(key)) return false;
      electron.held.add(key);
      return true;
    },
    unregister: (key: string) => electron.held.delete(key),
  },
}));

vi.mock("electron-log", () => ({ default: { error: vi.fn() } }));

const handlers = {
  fullScreen: vi.fn(),
  currentScreen: vi.fn(),
  area: vi.fn(),
  session: vi.fn(),
  sessionSnap: vi.fn(),
};

describe("ShortcutService", () => {
  let service: ShortcutService;
  const sync = (signedIn: boolean, sessionActive: boolean) =>
    service.sync({ signedIn, sessionActive }, handlers);

  beforeEach(() => {
    electron.held.clear();
    electron.taken.clear();
    service = new ShortcutService();
  });

  it("takes no shortcut before sign-in", () => {
    sync(false, false);

    expect(electron.held.size).toBe(0);
  });

  it("leaves the in-session shortcut to other apps outside a session", () => {
    sync(true, false);

    expect(electron.held.has(SHORTCUTS.session)).toBe(true);
    expect(electron.held.has(SHORTCUTS.sessionSnap)).toBe(false);

    sync(true, true);
    expect(electron.held.has(SHORTCUTS.sessionSnap)).toBe(true);

    sync(true, false);
    expect(electron.held.has(SHORTCUTS.sessionSnap)).toBe(false);
  });

  it("releases capture shortcuts on sign-out", () => {
    sync(true, false);

    sync(false, false);

    expect(electron.held.size).toBe(0);
  });

  it("can still stop a session that outlives the sign-in", () => {
    sync(false, true);

    expect(electron.held.has(SHORTCUTS.session)).toBe(true);
    expect(electron.held.has(SHORTCUTS.area)).toBe(false);
  });

  it("reports a shortcut held elsewhere once, and retries it", () => {
    electron.taken.add(SHORTCUTS.area);

    expect(sync(true, false)).toEqual([SHORTCUTS.area]);
    expect(sync(true, false)).toEqual([]);

    electron.taken.clear();
    sync(true, false);
    expect(electron.held.has(SHORTCUTS.area)).toBe(true);
  });
});

describe("welcome screen shortcut hints", () => {
  const registered = [
    SHORTCUTS.fullScreen,
    SHORTCUTS.currentScreen,
    SHORTCUTS.area,
  ];

  it("shows the registered shortcuts on Windows and Linux", () => {
    expect(
      captureShortcutHints(false).map((h) => h.keys.replace(/ /g, ""))
    ).toEqual(registered.map((a) => a.replace("Control", "Ctrl")));
  });

  it("shows the registered shortcuts with Mac key symbols", () => {
    expect(
      captureShortcutHints(true).map((h) => h.keys.replace(/ /g, ""))
    ).toEqual(registered.map((a) => a.replace("Control+Shift+", "⌃⇧+")));
  });
});
