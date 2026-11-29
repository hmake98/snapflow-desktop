import { shell, type WebContents } from "electron";

/** Open a web page in the default browser. Other link types are refused. */
export async function openWebLink(url: string): Promise<void> {
  const link = new URL(url);
  if (link.protocol !== "https:") {
    throw new Error("Only https links can be opened");
  }
  await shell.openExternal(link.href);
}

function isSameSite(current: string, target: string): boolean {
  try {
    const from = new URL(current);
    const to = new URL(target);
    return from.protocol === to.protocol && from.host === to.host;
  } catch {
    return false;
  }
}

/**
 * Keep a window on the app's own pages: no new windows, no navigating
 * elsewhere, and no handing links to other applications.
 */
export function restrictWindowLinks(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => {
    if (!isSameSite(contents.getURL(), event.url)) event.preventDefault();
  });
  contents.session.setPermissionRequestHandler(
    (_contents, permission, callback) => {
      callback(permission !== "openExternal");
    }
  );
}
