/**
 * Debug Collector — Recorded Activity
 *
 * Defines which keys a session may record. Only keys that act or move are
 * kept; anything that produces text is never stored or passed on.
 */

const ACTION_KEYS = ["Enter", "NumpadEnter", "Escape", "Tab"];
const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const FUNCTION_KEYS = Array.from({ length: 12 }, (_, i) => `F${i + 1}`);

export const RECORDABLE_KEYS: readonly string[] = [
  ...ACTION_KEYS,
  ...ARROW_KEYS,
  ...FUNCTION_KEYS,
];

/** Keys too common in ordinary navigation to be worth listing in a report. */
const UNLISTED_SHORTCUTS = ["Tab", "Escape", ...ARROW_KEYS];

interface ActivityEntry {
  event?: { type?: string; data?: { key?: string } } | null;
}

function isRecordable(entry: unknown): boolean {
  const event = (entry as ActivityEntry | null)?.event;
  return (
    event?.type !== "keypress" ||
    RECORDABLE_KEYS.indexOf(event.data?.key ?? "") !== -1
  );
}

/**
 * Drop text-producing key events from a saved session's timeline. Returns the
 * same object when there is nothing to remove.
 */
export function withoutTypedText<T>(sessionData: T): T {
  const data = sessionData as
    { timeline?: unknown; eventCount?: number } | null | undefined;
  const timeline = data?.timeline;
  if (!Array.isArray(timeline)) return sessionData;

  const kept = timeline.filter(isRecordable);
  const removed = timeline.length - kept.length;
  if (removed === 0) return sessionData;

  return {
    ...data,
    timeline: kept,
    ...(typeof data.eventCount === "number"
      ? { eventCount: Math.max(0, data.eventCount - removed) }
      : {}),
  } as T;
}

/** Click count and action keys of a saved timeline, for report generation. */
export function summarizeTimeline(timeline: unknown[] | undefined): {
  clickCount: number;
  shortcuts: string[];
} {
  let clickCount = 0;
  const shortcuts: string[] = [];

  for (const entry of (timeline ?? []).filter(isRecordable)) {
    const event = (entry as ActivityEntry).event;
    if (event?.type === "click") clickCount++;
    if (event?.type !== "keypress") continue;

    const key = event.data.key === "NumpadEnter" ? "Enter" : event.data.key;
    if (
      UNLISTED_SHORTCUTS.indexOf(key) === -1 &&
      shortcuts.indexOf(key) === -1
    ) {
      shortcuts.push(key);
    }
  }

  return { clickCount, shortcuts };
}
