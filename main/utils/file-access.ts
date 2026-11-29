import fs from "fs";
import path from "path";
import { storageManager } from "./storage";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
};

/** A library file as a data URL, for the app window to display. */
export function readLibraryFileAsDataUrl(filePath: string): string {
  if (!storageManager.isLibraryFile(filePath)) {
    throw new Error("File not found in the SnapFlow library");
  }
  const ext = path.extname(filePath).toLowerCase();
  const base64 = fs.readFileSync(filePath).toString("base64");
  return `data:${MIME_TYPES[ext] ?? "image/png"};base64,${base64}`;
}

/** The library file a `snapflow://` URL points to, or null. */
export function libraryFileFromUrl(url: string): string | null {
  // Both snapflow:// and snapflow:/// carry an absolute path.
  let filePath = url.substring("snapflow://".length);
  if (!filePath.startsWith("/")) filePath = `/${filePath}`;

  const decodedPath = decodeURIComponent(filePath);
  return storageManager.isLibraryFile(decodedPath) ? decodedPath : null;
}
