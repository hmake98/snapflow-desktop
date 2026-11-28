/**
 * Debug Collector — Event Tracker
 *
 * Registers global mouse, scroll and action-key listeners via uiohook-napi.
 * Emits normalized DebugEvent objects to registered handlers.
 * Also maintains a rolling in-memory buffer for snapshot mode (last N seconds).
 */

import { EventEmitter } from "events";
import { randomUUID } from "crypto";
import log from "electron-log";
import { RECORDABLE_KEYS } from "./recorded-activity";
import type { DebugEvent } from "./types";

// Rolling buffer window in milliseconds (for snapshot "recent_events")
const BUFFER_WINDOW_MS = 3000;

type EventHandler = (event: DebugEvent) => void;

export class EventTracker extends EventEmitter {
  private active = false;
  private buffer: DebugEvent[] = [];
  // uiohook is lazily required so the app still starts if the native
  // module failed to build (e.g. on first install before electron-rebuild).

  private uiohook: any = null;
  private hookListeners: Array<[string, (e: any) => void]> = [];

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    private loadHook: () => any = () => require("uiohook-napi")
  ) {
    super();
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /** Start listening for global mouse and keyboard events. */
  start(): void {
    if (this.active) return;

    try {
      const { uIOhook, UiohookKey } = this.loadHook();
      if (!uIOhook) {
        log.warn(
          "[EventTracker] uiohook-napi loaded but uIOhook is undefined — native module may need rebuilding (run: npx electron-rebuild -f -w uiohook-napi)"
        );
        return;
      }
      this.uiohook = uIOhook;

      this.listen(
        "mousedown",
        (e: { x: number; y: number; button: number }) => {
          // Track left (1), right (2), and middle (3) clicks
          if (e.button < 1 || e.button > 3) return;
          this.handleEvent({
            id: randomUUID(),
            type: "click",
            timestamp: Date.now(),
            data: { x: e.x, y: e.y, button: e.button },
          });
        }
      );

      this.listen("keydown", (e: { keycode: number }) => {
        const key = this.resolveKeyName(e.keycode, UiohookKey);
        if (!key) return;
        this.handleEvent({
          id: randomUUID(),
          type: "keypress",
          timestamp: Date.now(),
          data: { key },
        });
      });

      this.listen(
        "wheel",
        (e: { x: number; y: number; rotation: number; direction: number }) => {
          // direction: 3 = down, 4 = up (uiohook-napi convention)
          const scrollDirection = e.direction === 3 ? "down" : "up";
          // Throttle: skip scroll events if one was recorded within 500ms
          const last = this.buffer[this.buffer.length - 1];
          if (
            last &&
            last.type === "scroll" &&
            Date.now() - last.timestamp < 500
          ) {
            return;
          }
          this.handleEvent({
            id: randomUUID(),
            type: "scroll",
            timestamp: Date.now(),
            data: {
              x: e.x,
              y: e.y,
              scrollDirection,
              scrollAmount: Math.abs(e.rotation ?? 1),
            },
          });
        }
      );

      uIOhook.start();
      this.active = true;
    } catch (err) {
      this.removeListeners();
      log.error("[EventTracker] Failed to start uiohook-napi:", err);
    }
  }

  /** Stop listening and clear internal state. */
  stop(): void {
    if (!this.active) return;
    try {
      this.uiohook?.stop();
    } catch (err) {
      log.warn("[EventTracker] Error stopping uiohook:", err);
    }
    this.removeListeners();
    this.buffer = [];
    this.uiohook = null;
    this.active = false;
  }

  /** Register a handler for every new event (used during a session). */
  onEvent(handler: EventHandler): void {
    this.on("event", handler);
  }

  /** Unregister a previously registered event handler. */
  offEvent(handler: EventHandler): void {
    this.off("event", handler);
  }

  /**
   * Return events from the rolling buffer that fall within the last
   * `windowMs` milliseconds.  Used by snapshot mode.
   */
  getRecentEvents(windowMs: number = BUFFER_WINDOW_MS): DebugEvent[] {
    const cutoff = Date.now() - windowMs;
    return this.buffer.filter((e) => e.timestamp >= cutoff);
  }

  isActive(): boolean {
    return this.active;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private listen(name: string, listener: (e: any) => void): void {
    this.uiohook.on(name, listener);
    this.hookListeners.push([name, listener]);
  }

  // The hook is a process-wide singleton, so listeners outlive stop().
  private removeListeners(): void {
    for (const [name, listener] of this.hookListeners) {
      this.uiohook?.removeListener(name, listener);
    }
    this.hookListeners = [];
  }

  private handleEvent(event: DebugEvent): void {
    // Add to rolling buffer
    this.buffer.push(event);
    // Prune buffer to the last BUFFER_WINDOW_MS
    const cutoff = Date.now() - BUFFER_WINDOW_MS;
    this.buffer = this.buffer.filter((e) => e.timestamp >= cutoff);

    // Notify session-level listeners
    this.emit("event", event);
  }

  /** Name of a key that may be recorded, or null for every other key. */
  private resolveKeyName(keycode: number, UiohookKey: any): string | null {
    const name = RECORDABLE_KEYS.find((key) => UiohookKey?.[key] === keycode);
    if (!name) return null;
    return name === "NumpadEnter" ? "Enter" : name;
  }
}

export const eventTracker = new EventTracker();
