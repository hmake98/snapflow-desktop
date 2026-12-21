export interface CapturedScreenshot {
  /** Distinguishes two captures even when their pixels are identical. */
  id: number;
  dataUrl: string;
  mode: string;
}

interface Receiver {
  send: (channel: string, ...args: unknown[]) => void;
}

/** Hands each new screenshot to the editor, whether or not it is already open. */
export class PendingCapture {
  private pending: CapturedScreenshot | null = null;
  private lastId = 0;

  /** Returns the capture's ID. */
  deliver(dataUrl: string, mode: string, receiver?: Receiver): number {
    this.pending = { id: ++this.lastId, dataUrl, mode };
    // Navigation covers an editor that is not open yet; it fetches the pending
    // capture on mount. An editor already open ignores navigation to its own
    // route and relies on the event.
    receiver?.send("navigate", "/annotate");
    receiver?.send("screenshot-captured", this.pending);
    return this.lastId;
  }

  take(): CapturedScreenshot | null {
    const capture = this.pending;
    this.pending = null;
    return capture;
  }
}
