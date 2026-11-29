import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  openWebLink,
  restrictWindowLinks,
} from "../../../main/utils/external-links";

const openExternal = vi.hoisted(() => vi.fn());

vi.mock("electron", () => ({ shell: { openExternal } }));

beforeEach(() => {
  openExternal.mockReset();
});

describe("opening a link in the browser", () => {
  it.each([
    "https://github.com/acme/app/issues/7",
    "https://projects.zoho.in/portal/p#zp/issues/custom-view/1",
    "https://github.com/hmake98/snapflow-desktop/releases/latest",
  ])("opens %s", async (url) => {
    await openWebLink(url);

    expect(openExternal).toHaveBeenCalledWith(url);
  });

  it.each([
    "http://example.com",
    "file:///Applications/Calculator.app",
    "smb://server/share",
    "mailto:someone@example.com",
    "javascript:alert(1)",
    "x-apple.systempreferences:com.apple.preference.security",
    "/Applications/Calculator.app",
    "",
  ])("does not open %j", async (url) => {
    await expect(openWebLink(url)).rejects.toThrow();
    expect(openExternal).not.toHaveBeenCalled();
  });
});

describe("links inside an app window", () => {
  function restricted(currentUrl: string) {
    const contents = {
      getURL: () => currentUrl,
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      session: { setPermissionRequestHandler: vi.fn() },
    };
    restrictWindowLinks(contents as any);
    return contents;
  }

  function navigates(currentUrl: string, url: string): boolean {
    const event = { url, preventDefault: vi.fn() };
    restricted(currentUrl).on.mock.calls[0][1](event);
    return event.preventDefault.mock.calls.length === 0;
  }

  it("opens no new windows", () => {
    const handler =
      restricted("app://./home").setWindowOpenHandler.mock.calls[0][0];

    expect(handler({ url: "https://example.com" })).toEqual({ action: "deny" });
  });

  it.each([
    ["app://./home", "app://./settings"],
    ["http://localhost:8888/home", "http://localhost:8888/auth"],
  ])("moves from %s to %s", (from, to) => {
    expect(navigates(from, to)).toBe(true);
  });

  it.each([
    ["app://./home", "https://example.com"],
    ["app://./home", "file:///etc/hosts"],
    ["http://localhost:8888/home", "http://localhost:9999/home"],
    ["", "https://example.com"],
  ])("does not move from %j to %s", (from, to) => {
    expect(navigates(from, to)).toBe(false);
  });

  it("hands no links to other applications", () => {
    const handler =
      restricted("app://./home").session.setPermissionRequestHandler.mock
        .calls[0][0];
    const allowed = (permission: string) => {
      const callback = vi.fn();
      handler(null, permission, callback);
      return callback.mock.calls[0][0];
    };

    expect(allowed("openExternal")).toBe(false);
    expect(allowed("clipboard-sanitized-write")).toBe(true);
  });
});
