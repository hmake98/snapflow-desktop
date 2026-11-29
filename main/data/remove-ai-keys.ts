import fs from "fs";
import path from "path";
import log from "electron-log";

const AI_SETTINGS_FILE = "snapflow-ai-settings.json";

/**
 * Deletes the AI provider keys that versions with the AI feature saved in
 * their own electron-store file, so they do not stay on disk.
 */
export function removeSavedAiKeys(userDataDir: string): void {
  try {
    fs.rmSync(path.join(userDataDir, AI_SETTINGS_FILE), { force: true });
  } catch (error) {
    log.warn("[App] Could not delete saved AI provider keys:", error);
  }
}
