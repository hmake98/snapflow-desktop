import { clipboard, ClipboardItem, nativeImage } from "electron";
import log from "electron-log";
import { storageManager } from "../utils/storage";

export interface Snap {
  id: string;
  title: string;
  description?: string;
  type?: string;
  filePath?: string;
  cloudFileUrl?: string;
  syncedTo?: {
    platform: string;
    externalId: string;
    url?: string;
    connectorId?: string;
  }[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A link for an http(s) URL; any other text is shown, escaped, unlinked. */
function htmlLink(url: string): string {
  const text = escapeHtml(url);
  try {
    const { protocol } = new URL(url);
    if (protocol === "https:" || protocol === "http:") {
      return `<a href="${text}">${text}</a>`;
    }
  } catch {
    // not a URL
  }
  return text;
}

/**
 * ClipboardService generates and copies bug report text to the system clipboard.
 *
 * Unsynced snaps: title + description + embedded screenshot image
 * Synced snaps:   title + description + cloud URL + GitHub/Zoho links
 */
export class ClipboardService {
  generateBugMessage(snap: Snap): string {
    const lines: string[] = [];

    if (snap.title) {
      lines.push(`Bug: ${snap.title}`);
    }

    if (snap.description) {
      lines.push("");
      lines.push("Description:");
      lines.push(snap.description);
    }

    // Cloud media URL
    if (snap.cloudFileUrl) {
      lines.push("");
      lines.push("Screenshot:");
      lines.push(snap.cloudFileUrl);
    }

    // GitHub issue link
    const githubSync = snap.syncedTo?.find((s) => s.platform === "github");
    if (githubSync?.url) {
      lines.push("");
      lines.push("GitHub Issue:");
      lines.push(githubSync.url);
    }

    // Zoho ticket link
    const zohoSync = snap.syncedTo?.find((s) => s.platform === "zoho");
    if (zohoSync?.url) {
      lines.push("");
      lines.push("Zoho Ticket:");
      lines.push(zohoSync.url);
    }

    return lines.join("\n");
  }

  private buildHtmlMessage(snap: Snap, imageBase64: string): string {
    const parts: string[] = [];

    if (snap.title)
      parts.push(`<p><strong>Bug:</strong> ${escapeHtml(snap.title)}</p>`);
    if (snap.description)
      parts.push(
        `<p><strong>Description:</strong><br>${escapeHtml(snap.description).replace(/\n/g, "<br>")}</p>`
      );

    const githubSync = snap.syncedTo?.find((s) => s.platform === "github");
    if (githubSync?.url)
      parts.push(
        `<p><strong>GitHub Issue:</strong> ${htmlLink(githubSync.url)}</p>`
      );

    const zohoSync = snap.syncedTo?.find((s) => s.platform === "zoho");
    if (zohoSync?.url)
      parts.push(
        `<p><strong>Zoho Ticket:</strong> ${htmlLink(zohoSync.url)}</p>`
      );

    parts.push(
      `<img src="data:image/png;base64,${imageBase64}" alt="Screenshot">`
    );

    return parts.join("\n");
  }

  async copyBugReport(snap: Snap): Promise<string> {
    const message = this.generateBugMessage(snap);

    // Always try to embed the screenshot image directly in clipboard.
    // This works for unsynced snaps (local file) as well as synced ones.
    // Attachment takes priority — include image + text + html formats.
    if (snap.filePath) {
      try {
        if (storageManager.isLibraryFile(snap.filePath)) {
          const image = nativeImage.createFromPath(snap.filePath);
          if (!image.isEmpty()) {
            const png = image.toPNG();
            const html = this.buildHtmlMessage(snap, png.toString("base64"));
            // Write all three formats:
            // - image: Slack picks this and shows it as an attachment
            // - html:  Teams/Notion pick this and render text + embedded image
            // - text:  plain text fallback for text-only fields
            await clipboard.write([
              new ClipboardItem({
                "text/plain": message,
                "text/html": html,
                "image/png": new Blob([new Uint8Array(png)], {
                  type: "image/png",
                }),
              }),
            ]);
            return message;
          }
        }
      } catch (err) {
        log.warn(
          "[Clipboard] Failed to embed image, falling back to text only:",
          err
        );
      }
    }

    await clipboard.writeText(message);
    return message;
  }
}

export const clipboardService = new ClipboardService();
