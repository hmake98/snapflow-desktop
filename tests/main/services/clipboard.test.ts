import { beforeEach, describe, expect, it, vi } from "vitest";
import { clipboardService } from "../../../main/services/clipboard";

const write = vi.hoisted(() => vi.fn());

vi.mock("electron", () => ({
  clipboard: { write, writeText: vi.fn() },
  ClipboardItem: class {
    constructor(readonly items: Record<string, unknown>) {}
  },
  nativeImage: {
    createFromPath: () => ({
      isEmpty: () => false,
      toPNG: () => Buffer.from("image"),
    }),
  },
}));
vi.mock("electron-log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../../main/utils/storage", () => ({
  storageManager: { isLibraryFile: () => true },
}));

async function copiedHtml(url: string): Promise<string> {
  await clipboardService.copyBugReport({
    id: "SF-1",
    title: "Broken",
    filePath: "/library/capture.png",
    syncedTo: [{ platform: "github", externalId: "1", url }],
  });
  return write.mock.calls[0][0][0].items["text/html"];
}

describe("copying a bug report", () => {
  beforeEach(() => write.mockReset());

  it("links an https tracker URL", async () => {
    expect(await copiedHtml("https://github.com/acme/app/issues/1")).toContain(
      '<a href="https://github.com/acme/app/issues/1">'
    );
  });

  it("escapes a tracker URL so it cannot add markup", async () => {
    const html = await copiedHtml(
      'https://x.test/"><img src=x onerror=alert(1)>'
    );

    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;");
  });

  it("links an http tracker URL", async () => {
    expect(await copiedHtml("http://tracker.local/issues/1")).toContain(
      '<a href="http://tracker.local/issues/1">'
    );
  });

  it.each(["javascript:alert(1)", "data:text/html,<b>x</b>"])(
    "shows %s as text, not a link",
    async (url) => {
      const html = await copiedHtml(url);

      expect(html).not.toContain("<a ");
      expect(html).not.toContain("<b>");
      expect(html).toContain(url.replace("<b>x</b>", "&lt;b&gt;x&lt;/b&gt;"));
    }
  );
});
