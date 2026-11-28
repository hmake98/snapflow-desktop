export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Pick the `desktopCapturer` source for a display. A source's `id` is a
 * sequence number unrelated to the display; `display_id` is the field that
 * matches `Display.id`. Some platforms leave it empty, in which case there is
 * nothing to match on and the first screen source is used.
 */
export function findScreenSource<T extends { id: string; display_id: string }>(
  sources: T[],
  displayId: number
): T | undefined {
  const screens = sources.filter((s) => s.id.startsWith("screen"));
  const match = screens.find((s) => s.display_id === String(displayId));
  if (match) return match;

  const cannotMatch =
    screens.length === 1 || screens.every((s) => !s.display_id);
  return cannotMatch ? screens[0] : undefined;
}

/**
 * Convert a selection drawn inside an overlay window into a crop rectangle on
 * that display's screenshot.
 */
export function selectionToCrop({
  selection,
  viewport,
  windowBounds,
  displayBounds,
  imageSize,
}: {
  /** CSS pixels relative to the overlay's top-left corner. */
  selection: Rect;
  /** CSS size of the overlay page. */
  viewport: Size;
  /** Where the overlay actually ended up, which the OS may have adjusted. */
  windowBounds: Rect;
  displayBounds: Rect;
  imageSize: Size;
}): Rect {
  const toAxis = (
    start: number,
    length: number,
    viewportLength: number,
    windowStart: number,
    windowLength: number,
    displayStart: number,
    displayLength: number,
    imageLength: number
  ) => {
    const toImage = (css: number) =>
      Math.round(
        ((windowStart - displayStart + (css * windowLength) / viewportLength) *
          imageLength) /
          displayLength
      );
    const from = Math.min(Math.max(toImage(start), 0), imageLength - 1);
    const to = Math.min(Math.max(toImage(start + length), 0), imageLength);
    return { from, length: Math.max(to - from, 1) };
  };

  const horizontal = toAxis(
    selection.x,
    selection.width,
    viewport.width,
    windowBounds.x,
    windowBounds.width,
    displayBounds.x,
    displayBounds.width,
    imageSize.width
  );
  const vertical = toAxis(
    selection.y,
    selection.height,
    viewport.height,
    windowBounds.y,
    windowBounds.height,
    displayBounds.y,
    displayBounds.height,
    imageSize.height
  );

  return {
    x: horizontal.from,
    y: vertical.from,
    width: horizontal.length,
    height: vertical.length,
  };
}
