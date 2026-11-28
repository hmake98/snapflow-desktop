import { globalShortcut } from "electron";
import log from "electron-log";

export const SHORTCUTS = {
  fullScreen: "Control+Shift+1",
  currentScreen: "Control+Shift+2",
  area: "Control+Shift+3",
  session: "F9",
  sessionSnap: "Control+Shift+S",
} as const;

export type ShortcutAction = keyof typeof SHORTCUTS;

export interface ShortcutState {
  signedIn: boolean;
  sessionActive: boolean;
}

const WANTED: Record<ShortcutAction, (state: ShortcutState) => boolean> = {
  fullScreen: (s) => s.signedIn,
  currentScreen: (s) => s.signedIn,
  area: (s) => s.signedIn,
  // Stays available while a session runs so it can always be stopped.
  session: (s) => s.signedIn || s.sessionActive,
  sessionSnap: (s) => s.sessionActive,
};

/**
 * Global shortcuts are taken from every other application, so each is held only
 * while it can do something.
 */
export class ShortcutService {
  private held = new Set<ShortcutAction>();
  private reported = new Set<ShortcutAction>();

  /**
   * Bring the registrations in line with `state`.
   * @returns Accelerators that could not be registered and have not been
   *          returned before, so each is reported to the user once.
   */
  sync(
    state: ShortcutState,
    handlers: Record<ShortcutAction, () => void>
  ): string[] {
    const failed: string[] = [];

    for (const action of Object.keys(SHORTCUTS) as ShortcutAction[]) {
      const accelerator = SHORTCUTS[action];
      const wanted = WANTED[action](state);

      if (!wanted && this.held.has(action)) {
        globalShortcut.unregister(accelerator);
        this.held.delete(action);
      } else if (wanted && !this.held.has(action)) {
        if (globalShortcut.register(accelerator, handlers[action])) {
          this.held.add(action);
        } else {
          log.error(`[Shortcuts] Failed to register ${accelerator}`);
          if (!this.reported.has(action)) {
            this.reported.add(action);
            failed.push(accelerator);
          }
        }
      }
    }

    return failed;
  }
}

export const shortcutService = new ShortcutService();
