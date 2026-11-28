export interface Capture {
  id: number;
  dataUrl: string;
}

interface CaptureSource {
  onScreenshotCaptured: (callback: (capture: Capture) => void) => () => void;
  getPendingScreenshot: () => Promise<{ success: boolean; data?: Capture }>;
}

/**
 * Feed the editor every screenshot: the one waiting when it opened, and any
 * taken while it stays open. The same capture can arrive both ways and is
 * passed on once, so edits already made to it survive.
 */
export function subscribeToCaptures(
  source: CaptureSource,
  onCapture: (capture: Capture) => void
): () => void {
  let latestId = 0;

  const accept = (capture: Capture) => {
    if (capture.id <= latestId) return;
    latestId = capture.id;
    onCapture(capture);
  };

  const unsubscribe = source.onScreenshotCaptured(accept);
  // Fetching consumes the pending capture, so it is delivered even if React has
  // since re-run the effect; dropping it would lose the screenshot.
  source
    .getPendingScreenshot()
    .then((result) => {
      if (result.success && result.data) accept(result.data);
    })
    .catch((error) =>
      console.error("[Annotate] Error getting pending screenshot:", error)
    );

  return unsubscribe;
}
